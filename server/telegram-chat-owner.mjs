// A private Telegram chat serves one CrewCheck account: the last one linked with /start.
// Groups (negative ids) are left alone, because several accounts may share one on purpose.
const accountKey = (value) => String(value || '').trim().toLowerCase();
export const isPrivateTelegramChat = (chatId) => /^[1-9][0-9]{0,19}$/.test(String(chatId ?? ''));

// True only when link-chat names a different account. A missing or unreadable reverse record keeps
// the current behaviour, so older links do not lose their notices.
export function chatHeldByAnotherAccount(email, chatId, reverse) {
  if (!isPrivateTelegramChat(chatId)) return false;
  const holder = accountKey(reverse?.email);
  return Boolean(holder && holder !== accountKey(email));
}

// `db.query` is mysql2's: it resolves to [rows].
export async function telegramChatMovedAway(db, email, chatId) {
  if (!isPrivateTelegramChat(chatId)) return false;
  const [rows] = await db.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? LIMIT 1', [`link-chat:${chatId}`]);
  let reverse = rows?.[0]?.payload;
  if (typeof reverse === 'string') { try { reverse = JSON.parse(reverse); } catch { reverse = null; } }
  return chatHeldByAnotherAccount(email, chatId, reverse);
}

const PUT = 'INSERT INTO crewcheck_telegram_state (state_key,payload,updated_at) VALUES (?,?,NOW()) ON DUPLICATE KEY UPDATE payload=VALUES(payload),updated_at=NOW()';
const linkKeys = (link) => [`link-email:${accountKey(link.email)}`, `link-chat:${link.chatId}`, ...(link.code ? [`link-code:${link.code}`] : [])];
// MySQL picks a victim when two links are saved at once; it rolled back, so running it again is safe.
async function inTransaction(pool, run, retries = 3) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await run(connection);
    await connection.commit();
    return result;
  } catch (error) {
    try { await connection.rollback(); } catch {}
    if (error?.code !== 'ER_LOCK_DEADLOCK' || retries <= 0) throw error;
  } finally { connection.release(); }
  await new Promise((resolve) => setTimeout(resolve, 10 + Math.random() * 40));
  return inTransaction(pool, run, retries - 1);
}

// Records a confirmed /start. In one transaction, every address that still points other accounts to
// this private chat goes away and the new link is written. Rosters and preferences of the other
// accounts stay; only the chat is removed. Throws when the database refuses: nothing changes.
export async function moveTelegramChat(pool, link) {
  const chat = String(link.chatId), owner = accountKey(link.email);
  const sameChat = "JSON_UNQUOTE(JSON_EXTRACT(payload,'$.chatId'))=?";
  await inTransaction(pool, async (connection) => {
    if (isPrivateTelegramChat(chat)) {
      await connection.query(`DELETE FROM crewcheck_telegram_state WHERE (state_key LIKE 'link-email:%' OR state_key LIKE 'link-code:%')
        AND ${sameChat} AND LOWER(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(payload,'$.email')),''))<>?`, [chat, owner]);
      await connection.query(`UPDATE crewcheck_telegram_state SET payload=JSON_SET(payload,'$.chatId',''),updated_at=updated_at
        WHERE state_key LIKE 'snapshot:%' AND state_key NOT IN (?,?) AND ${sameChat}`, [`snapshot:${owner}`, `snapshot:telegram:${chat}`, chat]);
    }
    for (const key of linkKeys(link)) await connection.query(PUT, [key, JSON.stringify(link)]);
    await connection.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?', [`pending:${link.code}`]);
  });
}

const sameLink = (a, b) => ['chatId', 'code', 'linkedAt'].every((field) => String(a?.[field] || '') === String(b?.[field] || ''));
// Updates details (such as the username) of a link read earlier. Returns false, writing nothing, when
// the link changed meanwhile: a late reply must never give the chat back to the previous account.
export async function updateTelegramLinkIfCurrent(pool, link) {
  return inTransaction(pool, async (connection) => {
    const read = async (key) => {
      const [rows] = await connection.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE', [key]);
      const payload = rows[0]?.payload;
      return typeof payload === 'string' ? JSON.parse(payload) : payload || null;
    };
    const current = await read(`link-email:${accountKey(link.email)}`);
    if (!current || !sameLink(current, link)) return false;
    if (chatHeldByAnotherAccount(link.email, link.chatId, await read(`link-chat:${link.chatId}`))) return false;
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
