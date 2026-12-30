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

// Drops every address that still points other accounts to this chat. Their rosters and preferences
// stay; only the chat is removed. Throws when the database refuses, so the caller does not link.
export async function releaseTelegramChatFromOtherAccounts(pool, chatId, email) {
  const chat = String(chatId ?? ''), owner = accountKey(email);
  if (!pool || !isPrivateTelegramChat(chat) || !owner) return;
  const sameChat = "JSON_UNQUOTE(JSON_EXTRACT(payload,'$.chatId'))=?";
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.query(`DELETE FROM crewcheck_telegram_state WHERE (state_key LIKE 'link-email:%' OR state_key LIKE 'link-code:%')
      AND ${sameChat} AND LOWER(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(payload,'$.email')),''))<>?`, [chat, owner]);
    await connection.query(`UPDATE crewcheck_telegram_state SET payload=JSON_SET(payload,'$.chatId',''),updated_at=updated_at
      WHERE state_key LIKE 'snapshot:%' AND state_key NOT IN (?,?) AND ${sameChat}`, [`snapshot:${owner}`, `snapshot:telegram:${chat}`, chat]);
    await connection.commit();
  } catch (error) {
    try { await connection.rollback(); } catch {}
    throw error;
  } finally { connection.release(); }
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
