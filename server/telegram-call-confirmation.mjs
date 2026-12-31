import crypto from 'node:crypto';
import { inTransaction } from './telegram-chat-owner.mjs';

// One call request, from the /ligacao button to the provider's answer. The row in the database is what makes
// the button work once: a double tap, a repeated Telegram event or another server process finds it taken.
//   open     the button was shown (valid for OPEN_MINUTES)
//   calling  pressed; one unit was charged in the same transaction
//   (gone)   the call was accepted, or the unit was given back
const PREFIX = 'call-confirm:';
const OPEN_MINUTES = 5;
// Longer than the provider timeout (18 s) and than the 90 s a replaced server may still run.
const INTERRUPTED_MINUTES = 3;
const field = (name) => `JSON_UNQUOTE(JSON_EXTRACT(payload,'$.${name}'))`;

export async function openCallConfirmation(pool, { email, chatId }) {
  const token = crypto.randomBytes(15).toString('base64url');
  await pool.query('INSERT INTO crewcheck_telegram_state (state_key,payload,updated_at) VALUES (?,?,NOW(3))',
    [PREFIX + token, JSON.stringify({ email, chatId: String(chatId), status: 'open' })]);
  return token;
}

// For consumePlatformUsage: runs inside the transaction that charges the unit. `db` is the platform adapter.
export const claimCallConfirmation = (token, { email, chatId, admin = false }) => async (db, monthKey = '') => {
  const claimed = await db.query(`UPDATE crewcheck_telegram_state
    SET payload=JSON_SET(payload,'$.status','calling','$.monthKey',$1,'$.charged',$2),updated_at=NOW(3)
    WHERE state_key=$3 AND ${field('status')}='open' AND ${field('email')}=$4 AND ${field('chatId')}=$5
      AND updated_at>NOW(3) - INTERVAL ${OPEN_MINUTES} MINUTE`, [monthKey, admin ? 'no' : 'yes', PREFIX + token, email, String(chatId)]);
  return claimed.rowCount === 1;
};

export async function finishCallConfirmation(pool, token) {
  await pool.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?', [PREFIX + token]);
}

// Gives the unit back once: whoever removes the row is the one that refunds, in the same transaction.
export async function refundCallConfirmation(pool, token) {
  return inTransaction(pool, async (connection) => {
    const [rows] = await connection.query(`SELECT ${field('email')} AS email,${field('monthKey')} AS monthKey,${field('charged')} AS charged
      FROM crewcheck_telegram_state WHERE state_key=? AND ${field('status')}='calling' FOR UPDATE`, [PREFIX + token]);
    if (!rows.length) return false;
    await connection.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?', [PREFIX + token]);
    if (rows[0].charged === 'yes') await connection.query(`UPDATE crewcheck_platform_usage SET used=GREATEST(0,used-1),updated_at=CURRENT_TIMESTAMP(3)
      WHERE email=? AND month_key=? AND usage_kind='wakeup_call'`, [rows[0].email, rows[0].monthKey]);
    return true;
  });
}

// A server that stopped in the middle of a call left it without an answer. The call is not made again,
// and nobody pays for a call that was not confirmed. Returns how many were given back.
export async function settleInterruptedCalls(pool) {
  await pool.query(`DELETE FROM crewcheck_telegram_state WHERE state_key LIKE '${PREFIX}%' AND ${field('status')}='open'
    AND updated_at<NOW(3) - INTERVAL ${OPEN_MINUTES} MINUTE`);
  const [rows] = await pool.query(`SELECT state_key FROM crewcheck_telegram_state WHERE state_key LIKE '${PREFIX}%' AND ${field('status')}='calling'
    AND updated_at<NOW(3) - INTERVAL ${INTERRUPTED_MINUTES} MINUTE`);
  let refunded = 0;
  for (const row of rows) if (await refundCallConfirmation(pool, row.state_key.slice(PREFIX.length))) refunded += 1;
  return refunded;
}
