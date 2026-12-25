import crypto from 'node:crypto';

const LIVE = ['accepted', 'pending'];

// Asking again must never undo an accepted connection, change its permissions
// or open a second, reversed invitation for the same two people.
export async function requestPeerConnection(db, requester, target, permissions) {
  const found = await db.query('SELECT requester_email,status FROM crewcheck_platform_connections WHERE (requester_email=$1 AND target_email=$2) OR (requester_email=$2 AND target_email=$1)', [requester, target]);
  const current = LIVE.map(status => found.rows.find(row => row.status === status)).find(Boolean);
  if (current?.status === 'accepted') return { created: false, message: 'Vocês já estão conectados.' };
  if (current) return { created: false, message: current.requester_email === requester ? 'Convite já enviado. Falta o colega aceitar.' : 'Este colega já convidou você. Aceite em Conexões.' };
  await db.query(
    `INSERT INTO crewcheck_platform_connections(id,requester_email,target_email,status,permissions)
       VALUES($1,$2,$3,'pending',$4)
       ON DUPLICATE KEY UPDATE status='pending',permissions=VALUES(permissions),updated_at=NOW()`,
    [crypto.randomUUID(), requester, target, JSON.stringify(permissions)],
  );
  return { created: true, message: 'Convite enviado. Falta o colega aceitar.' };
}
