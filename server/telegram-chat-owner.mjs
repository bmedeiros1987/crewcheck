// A private Telegram chat serves one CrewCheck account: the last one linked with /start.
// Groups (negative ids) are left alone, because several accounts may share one on purpose.
const accountKey = (value) => String(value || '').trim().toLowerCase();
export const isPrivateTelegramChat = (chatId) => /^[1-9][0-9]{0,19}$/.test(String(chatId ?? ''));

const parsed = (value) => { if (typeof value !== 'string') return value || null; try { return JSON.parse(value); } catch { return null; } };
const linkedTime = (link) => { const time = Date.parse(link?.linkedAt); return Number.isFinite(time) ? time : -Infinity; };

// `account` keeps the owner of a row hidden from the previous server version (retireStaleTelegramAddresses).
const linkAccount = (link) => accountKey(link?.email || link?.account);

// Who holds a private chat now: the account of the newest confirmed /start, if it still uses the chat.
// `link-chat` alone is not enough: during a deploy, the previous version can write an older link over
// it. A late write keeps its old `linkedAt`, and `link-code` keeps every /start, so the newest record
// still tells who came last. Nobody holds the chat (`released`), and older accounts do not get it back,
// when that account moved on to another private chat or was deleted (it then has no `link-email`).
// `rows` are the link rows of the chat and `ownRows(account)` those of one account, as { key, link }.
async function holderOf(chat, rows, ownRows) {
  const found = rows.map(({ key, link }) => ({ reverse: key === `link-chat:${chat}`, link })).filter(({ link }) => linkAccount(link) || link?.removed);
  if (!found.length) return { link: null };
  const newest = Math.max(...found.map((item) => linkedTime(item.link)));
  const latest = found.filter((item) => linkedTime(item.link) === newest);
  const winner = latest.find((item) => item.reverse) || latest[0];
  const owner = linkAccount(winner.link);
  if (!winner.reverse && latest.some((item) => linkAccount(item.link) !== owner)) return { ambiguous: true, link: null, owner: '' };
  const own = owner ? await ownRows(owner) : [];
  const left = !own.some(({ key }) => key === `link-email:${owner}`)
    || own.some(({ link }) => isPrivateTelegramChat(link?.chatId) && String(link.chatId) !== chat && linkedTime(link) > newest);
  return left ? { released: true, link: null, owner } : { link: { ...winner.link, email: owner }, owner };
}

const linkRow = (row) => ({ key: row.state_key, link: parsed(row.payload) });
// `db.query` is mysql2's ([rows]).
export async function telegramChatHolder(db, chatId) {
  const chat = String(chatId ?? '');
  if (!isPrivateTelegramChat(chat)) return { link: null };
  const [rows] = await db.query(`SELECT state_key,payload FROM crewcheck_telegram_state WHERE state_key=?
    OR (state_key LIKE 'link-%' AND JSON_UNQUOTE(JSON_EXTRACT(payload,'$.chatId'))=?)`, [`link-chat:${chat}`, chat]);
  return holderOf(chat, (rows || []).map(linkRow), async (owner) => {
    const [own] = await db.query(`SELECT state_key,payload FROM crewcheck_telegram_state WHERE state_key LIKE 'link-%'
      AND LOWER(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(payload,'$.email')),JSON_UNQUOTE(JSON_EXTRACT(payload,'$.account'))))=?`, [owner]);
    return (own || []).map(linkRow);
  });
}

// True when this account must not use the chat: another one holds it, it was left, or it cannot be told.
export async function telegramChatMovedAway(db, email, chatId) {
  if (!isPrivateTelegramChat(chatId)) return false;
  const holder = await telegramChatHolder(db, chatId);
  return Boolean(holder.ambiguous || holder.released || (holder.link && holder.owner !== accountKey(email)));
}

const PUT = 'INSERT INTO crewcheck_telegram_state (state_key,payload,updated_at) VALUES (?,?,NOW()) ON DUPLICATE KEY UPDATE payload=VALUES(payload),updated_at=NOW()';
const linkKeys = (link) => [`link-email:${accountKey(link.email)}`, `link-chat:${link.chatId}`, ...(link.code ? [`link-code:${link.code}`] : [])];
// MySQL picks a victim when two links are saved at once; it rolled back, so running it again is safe.
// `before` runs on the same connection, ahead of the transaction, and its answer goes to `run`.
export async function inTransaction(pool, run, retries = 3, before = null) {
  const connection = await pool.getConnection();
  try {
    const found = await before?.(connection);
    // Applies to this transaction only. A weaker level would let two first links of a chat miss each other.
    await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await connection.beginTransaction();
    const result = await run(connection, found);
    await connection.commit();
    return result;
  } catch (error) {
    try { await connection.rollback(); } catch {}
    if (error?.code !== 'ER_LOCK_DEADLOCK' || retries <= 0) throw error;
  } finally { connection.release(); }
  await new Promise((resolve) => setTimeout(resolve, 10 + Math.random() * 40));
  return inTransaction(pool, run, retries - 1, before);
}

// When the person sent the /start. Telegram may deliver a late one after a newer one, and the order of
// sending is what counts. A link saved without `requestedAt` only has the time it was processed.
const sentTime = (link) => { const time = Date.parse(link?.requestedAt); return Number.isFinite(time) ? time : null; };
// Only the account's own links count, and in a private chat also those of whoever used it.
export function telegramLinkSuperseded(links, link) {
  const sent = sentTime(link);
  if (sent === null) return false;
  return links.some((other) => {
    const sameChat = String(other?.chatId ?? '') === String(link.chatId), before = sentTime(other);
    if (linkAccount(other) !== accountKey(link.email) && !(sameChat && isPrivateTelegramChat(link.chatId))) return false;
    if (before === null) return sent < Math.floor(linkedTime(other) / 1000) * 1000;
    // Two messages in the same second: the number tells the order, but only inside one chat.
    return before > sent || (before === sent && sameChat && Number(other.messageId) > Number(link.messageId));
  });
}

// Records a confirmed /start. In one transaction, every address that still points other accounts to
// this private chat goes away and the new link is written. Rosters and preferences of the other
// accounts stay; only the chat is removed. `link-code` stays: it is the proof of who came last. Throws when the database refuses: nothing changes.
// Returns false, using up the code but changing no link, when a /start sent later was already recorded.
export async function moveTelegramChat(pool, link) {
  const chat = String(link.chatId), owner = accountKey(link.email), mine = `link-email:${owner}`;
  const sameChat = "JSON_UNQUOTE(JSON_EXTRACT(payload,'$.chatId'))=?";
  const related = async (db) => (await db.query(`SELECT state_key,payload FROM crewcheck_telegram_state WHERE state_key LIKE 'link-%' AND (${sameChat}
    OR LOWER(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(payload,'$.email')),JSON_UNQUOTE(JSON_EXTRACT(payload,'$.account'))))=?)`, [chat, owner]))[0].map(linkRow);
  const emailKeys = (rows) => [...new Set([mine, ...rows.map((row) => row.key).filter((key) => key.startsWith('link-email:'))])].sort();
  return inTransaction(pool, async (connection, locked) => {
    // Notices lock `link-email` before `link-chat`, so the same order here, and only the rows in use: another
    // order, or a lock on all links, would cancel transactions of other accounts. The rows are found first, without a lock,
    // and read again after it, because a link may have been saved in between.
    for (const key of [...locked, `link-chat:${chat}`]) await connection.query('SELECT state_key FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE', [key]);
    const rows = await related(connection);
    if (emailKeys(rows).some((key) => !locked.includes(key))) throw Object.assign(new Error('links changed meanwhile'), { code: 'ER_LOCK_DEADLOCK' });
    if (telegramLinkSuperseded(rows.map((row) => row.link), link)) {
      await connection.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?', [`pending:${link.code}`]);
      return false;
    }
    // The holder is the newest `linkedAt`, so it has to follow the order decided here.
    const newest = Math.max(...rows.map((row) => linkedTime(row.link)));
    if (!(linkedTime(link) > newest)) link.linkedAt = new Date(newest + 1).toISOString();
    if (isPrivateTelegramChat(chat)) {
      for (const { key, link: other } of rows) {
        if (key.startsWith('link-email:') && key !== mine && String(other?.chatId) === chat) await connection.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?', [key]);
      }
      await connection.query(`UPDATE crewcheck_telegram_state SET payload=JSON_SET(payload,'$.chatId',''),updated_at=updated_at
        WHERE state_key LIKE 'snapshot:%' AND state_key NOT IN (?,?) AND ${sameChat}`, [`snapshot:${owner}`, `snapshot:telegram:${chat}`, chat]);
    }
    for (const key of linkKeys(link)) await connection.query(PUT, [key, JSON.stringify(link)]);
    await connection.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?', [`pending:${link.code}`]);
    return true;
  }, 8, async (connection) => emailKeys(await related(connection)));
}

const sameLink = (a, b) => ['chatId', 'code', 'linkedAt'].every((field) => String(a?.[field] || '') === String(b?.[field] || ''));
// Updates details (such as the username) of a link read earlier. Returns false, writing nothing, when
// the link changed meanwhile: a late reply must never give the chat back to the previous account.
export async function updateTelegramLinkIfCurrent(pool, link) {
  return inTransaction(pool, async (connection) => {
    const read = async (key) => {
      const [rows] = await connection.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE', [key]);
      return parsed(rows[0]?.payload);
    };
    const current = await read(`link-email:${accountKey(link.email)}`);
    if (!current || !sameLink(current, link)) return false;
    await read(`link-chat:${link.chatId}`);
    if (await telegramChatMovedAway(connection, link.email, link.chatId)) return false;
    for (const key of linkKeys(link)) await connection.query(PUT, [key, JSON.stringify(link)]);
    return true;
  });
}

// The same update for the local file. `data` must have been read just now, with no await in between.
export function updateLocalTelegramLink(data, link) {
  if (!data?.linked || (data.linked[link.email] && !sameLink(data.linked[link.email], link))) return false;
  if (isPrivateTelegramChat(link.chatId) && Object.entries(data.linked).some(([key, other]) => accountKey(key) !== accountKey(link.email) && String(other?.chatId || '') === String(link.chatId))) return false;
  data.linked[link.email] = link;
  return true;
}

// Same rule for the local file copies. Both arguments are changed in place.
export function releaseLocalTelegramChat(links, snapshots, chatId, email) {
  const chat = String(chatId ?? ''), owner = accountKey(email);
  if (!isPrivateTelegramChat(chat) || !owner) return;
  for (const [key, link] of Object.entries(links || {})) {
    if (accountKey(key) !== owner && String(link?.chatId || '') === chat) delete links[key];
  }
  for (const [key, snapshot] of Object.entries(snapshots || {})) {
    if (![owner, `telegram:${chat}`].includes(accountKey(key)) && String(snapshot?.chatId || '') === chat) snapshot.chatId = '';
  }
}

// The server version before this rule knows nothing about it, and during a deploy both run together.
// For each notice, reset code and SOS, that version looks up `link-email` and `profile` in the database,
// and for SOS commands it takes the first row of the chat with an e-mail. So the new version removes from
// those rows every private chat that belongs to someone else, and the previous one finds no address.
// Each write repeats what was read (chat and time), so a link confirmed meanwhile is never touched.
// Returns the accounts that lost a chat.
export async function retireStaleTelegramAddresses(pool) {
  const field = (name) => `JSON_UNQUOTE(JSON_EXTRACT(payload,'$.${name}'))`;
  // Copies first: a copy is written after its link, so the links read next already include it.
  const [copyRows] = await pool.query(`SELECT state_key,${field('chatId')} AS chat FROM crewcheck_telegram_state
    WHERE (state_key LIKE 'snapshot:%' OR state_key LIKE 'profile:%') AND state_key NOT LIKE 'snapshot:telegram:%'`);
  const [linkRows] = await pool.query("SELECT state_key,payload FROM crewcheck_telegram_state WHERE state_key LIKE 'link-%'");
  const byChat = new Map(), byAccount = new Map(), holders = new Map(), displaced = new Set();
  const add = (map, key, row) => { if (map.has(key)) map.get(key).push(row); else map.set(key, [row]); };
  for (const row of linkRows.map(linkRow)) {
    const chat = row.key.startsWith('link-chat:') ? row.key.slice('link-chat:'.length) : String(row.link?.chatId ?? '');
    if (isPrivateTelegramChat(chat)) add(byChat, chat, row);
    if (linkAccount(row.link)) add(byAccount, linkAccount(row.link), row);
  }
  for (const [chat, rows] of byChat) holders.set(chat, await holderOf(chat, rows, async (owner) => byAccount.get(owner) || []));
  const asRead = `state_key=? AND ${field('chatId')}<=>? AND ${field('linkedAt')}<=>?`;
  for (const [chat, rows] of byChat) {
    const { owner, link: current } = holders.get(chat);
    if (owner === undefined) continue;
    for (const { key, link } of rows) {
      const account = linkAccount(link), read = [key, link?.chatId ?? null, link?.linkedAt ?? null];
      if (!account || account === owner) continue;
      displaced.add(account);
      if (key.startsWith('link-email:')) await pool.query(`DELETE FROM crewcheck_telegram_state WHERE ${asRead}`, read);
      else if (key.startsWith('link-chat:') && current) await pool.query(`UPDATE crewcheck_telegram_state SET payload=? WHERE ${asRead}`, [JSON.stringify(current), ...read]);
      else if (link.email) await pool.query(`UPDATE crewcheck_telegram_state SET payload=JSON_REMOVE(JSON_SET(payload,'$.account',?),'$.email') WHERE ${asRead}`, [account, ...read]);
    }
  }
  for (const { state_key: key, chat } of copyRows) {
    const owner = holders.get(String(chat))?.owner, account = accountKey(key.slice(key.indexOf(':') + 1));
    if (owner === undefined || owner === account) continue;
    displaced.add(account);
    await pool.query(`UPDATE crewcheck_telegram_state SET payload=JSON_SET(payload,'$.chatId',''${key.startsWith('profile:') ? ",'$.username',''" : ''}),updated_at=updated_at
      WHERE state_key=? AND ${field('chatId')}=?`, [key, chat]);
  }
  return [...displaced];
}

// Deleting an account keeps only the proof that a chat was linked and when, without the e-mail.
// With nothing left, the account linked before this one could get the chat back.
export const telegramLinkErasureStatement = (email) => [`UPDATE crewcheck_telegram_state SET payload=JSON_OBJECT(
    'chatId',JSON_UNQUOTE(JSON_EXTRACT(payload,'$.chatId')),'linkedAt',JSON_UNQUOTE(JSON_EXTRACT(payload,'$.linkedAt')),'removed',TRUE)
  WHERE (state_key LIKE 'link-chat:%' OR state_key LIKE 'link-code:%')
    AND LOWER(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(payload,'$.email')),JSON_UNQUOTE(JSON_EXTRACT(payload,'$.account'))))=$1`, [accountKey(email)]];

// The previous version sends critical weather from its own local copy of the roster, out of reach of the
// database. It does refuse a report older than the last one recorded there, so a held record, dated a few
// minutes ahead, stops it. The new version reads the record without the hold.
export async function holdPreviousVersionWeather(pool, stateKeys, now = Date.now()) {
  const until = new Date(now + 10 * 60_000).toISOString();
  for (const key of stateKeys) await pool.query(`INSERT INTO crewcheck_telegram_state (state_key,payload,updated_at)
    VALUES (?,JSON_OBJECT('observedAt',?,'held',TRUE),NOW()) ON DUPLICATE KEY UPDATE payload=IF(JSON_CONTAINS_PATH(payload,'one','$.held'),
      JSON_SET(payload,'$.observedAt',?),
      JSON_SET(payload,'$.heldObservedAt',COALESCE(JSON_UNQUOTE(JSON_EXTRACT(payload,'$.observedAt')),''),'$.observedAt',?,'$.held',TRUE))`, [key, until, until, until]);
}
export function withoutWeatherHold(state) {
  if (!state?.held) return state;
  const { held, heldObservedAt, observedAt, ...rest } = state;
  return heldObservedAt === undefined ? null : { ...rest, observedAt: heldObservedAt };
}
