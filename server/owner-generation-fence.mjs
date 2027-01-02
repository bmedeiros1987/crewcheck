import { dbPool, hasMainSessionClaims, matchesSessionProfile, requestToken, safeEmail, verifyJwt } from './v139/common.mjs';

const error = (status, code) => Object.assign(new Error(code), { status, code });
const keyPattern = /^(?:snapshot:|link-email:|link-chat:|link-code:|pending:|pending-owner:)[^\s]{1,240}$/;
const validKey = key => typeof key === 'string' && keyPattern.test(key);
const parse = raw => {
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
};

function checkedKey(key, email) {
  if (!validKey(key) || ((key.startsWith('snapshot:') || key.startsWith('link-email:') || key.startsWith('pending-owner:')) && key.slice(key.indexOf(':') + 1) !== email)) {
    throw error(403, 'OWNER_STATE_KEY_MISMATCH');
  }
  return key;
}

function classify(row, identity) {
  if (!row) return { status: 'absent' };
  const value = parse(row.payload);
  if (!value) return { status: 'invalid' };
  if (safeEmail(value.email) !== identity.email) return { status: 'owner-mismatch' };
  if (typeof value.ownerGeneration !== 'string' || !value.ownerGeneration) return { status: 'legacy-unproven' };
  if (value.ownerGeneration !== identity.generation) return { status: 'generation-mismatch' };
  return { status: 'current', value };
}

/**
 * Candidate for generation-aware legacy state. No disk fallback or legacy
 * adoption. Every mutation is performed while holding the same profile-row
 * lock as erasure. Callers must not perform network side effects here except the dedicated
 * bounded owner-message dispatcher, which holds this lock through admission.
 * A callback must be independently authenticated by its transport; its
 * binding key is only a pointer to durable authority, not an identity claim.
 */
export function createOwnerGenerationFence(dependencies = {}) {
  const db = dependencies.db || dbPool;
  const verify = dependencies.verify || verifyJwt;
  const token = dependencies.token || requestToken;
  async function pool() {
    const value = await db();
    if (!value) throw error(503,'DATABASE_OFFLINE');
    return value;
  }
  function requestIdentity(req) {
    const claims = verify(token(req));
    if (!hasMainSessionClaims(claims) || claims.mustChangePassword) throw error(401,'AUTH_REQUIRED');
    const frozen = Object.freeze({ ...claims });
    return Object.freeze({ email:safeEmail(frozen.email), generation:frozen.sub,
      valid: row => matchesSessionProfile(frozen,row) });
  }
  async function run(identity, callback) {
    const database = await pool();
    const connection = await database.getConnection();
    let started = false, committed = false, poisoned = false, active = false;
    try {
      try { await connection.beginTransaction(); started = true; } catch (cause) { poisoned = true; throw cause; }
      const [profiles] = await connection.query('SELECT email,public_id FROM crewcheck_platform_profiles WHERE email=? FOR UPDATE',[identity.email]);
      const row = profiles?.[0];
      if (!identity.valid(row)) throw error(401,'STALE_OWNER_GENERATION');
      active = true;
      const checkActive = () => { if (!active) throw error(409,'OWNER_LOCK_CLOSED'); };
      const read = async key => {
        checkActive();
        const [rows] = await connection.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE',[checkedKey(key,identity.email)]);
        checkActive();
        return classify(rows?.[0],identity);
      };
      async function put(key, next, create=false) {
        const old = await read(key);
        if (old.status !== (create ? 'absent' : 'current')) throw error(409,'OWNER_STATE_CONFLICT');
        if (!next || typeof next !== 'object' || Array.isArray(next) || safeEmail(next.email) !== identity.email || (next.ownerGeneration !== undefined && next.ownerGeneration !== identity.generation)) throw error(403,'OWNER_STATE_MISMATCH');
        const value = { ...next, email:identity.email, ownerGeneration:identity.generation };
        if (create) await connection.query('INSERT INTO crewcheck_telegram_state (state_key,payload,updated_at) VALUES (?,?,NOW(3))',[key,JSON.stringify(value)]);
        else await connection.query('UPDATE crewcheck_telegram_state SET payload=?,updated_at=NOW(3) WHERE state_key=?',[JSON.stringify(value),key]);
        return value;
      }
      async function remove(key) {
        const proof = await read(key);
        if (proof.status !== 'current') throw error(409,'OWNER_STATE_CONFLICT');
        await connection.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?',[key]);
      }
      const tx = Object.freeze({ email:identity.email, generation:identity.generation, read, create:(key,next)=>put(key,next,true), replace:(key,next)=>put(key,next), remove });
      const result = await callback(tx);
      active = false;
      if (!identity.valid(row)) throw error(401,'AUTH_REQUIRED');
      try { await connection.commit(); committed = true; } catch (cause) { poisoned = true; throw cause; }
      return result;
    } finally {
      active = false;
      if (started && !committed) {
        try { await connection.rollback(); } catch { poisoned = true; }
      }
      if (poisoned) connection.destroy(); else connection.release();
    }
  }
  function fromRequest(req) {
    const identity = requestIdentity(req);
    return Object.freeze({ email:identity.email, generation:identity.generation, withOwnerLock:callback=>run(identity,callback) });
  }
  async function withBoundOwnerState(key, callback) {
    // Snapshot the binding, then reacquire it under the owner lock. A stale
    // event cannot use a new owner's binding even if the key is reused.
    if (!validKey(key) || !/^(?:pending:|link-chat:|link-code:)/.test(key)) throw error(403,'OWNER_BINDING_KEY_INVALID');
    const database = await pool();
    const [rows] = await database.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? LIMIT 1',[key]);
    const binding = parse(rows?.[0]?.payload);
    const email = safeEmail(binding?.email), generation = binding?.ownerGeneration;
    if (!email || typeof generation !== 'string' || !generation) throw error(401,'OWNER_BINDING_UNPROVEN');
    // Require unique binding instance as well as owner generation. For links,
    // code is a random link instance; for pending, it is the one-use key.
    const code = binding.code;
    if (typeof code !== 'string' || !/^cc_[A-Za-z0-9_-]+$/.test(code)) throw error(401,'OWNER_BINDING_UNPROVEN');
    if (key.startsWith('pending:') && key !== 'pending:'+code || key.startsWith('link-code:') && key !== 'link-code:'+code || key.startsWith('link-chat:') && key !== 'link-chat:'+String(binding.chatId)) throw error(401,'OWNER_BINDING_UNPROVEN');
    const identity = {email,generation, valid:row=>safeEmail(row?.email)===email && row?.public_id===generation};
    return run(identity,async tx=>{
      const current = await tx.read(key);
      if (current.status !== 'current' || current.value.code !== code || String(current.value.chatId || '') !== String(binding.chatId || '')) throw error(401,'OWNER_BINDING_REVOKED');
      if (!key.startsWith('pending:')) {
        const canonical = await tx.read('link-email:'+email);
        if (canonical.status !== 'current' || canonical.value.code !== code || String(canonical.value.chatId || '') !== String(binding.chatId || '')) throw error(401,'OWNER_BINDING_REVOKED');
      }
      return callback(tx,current.value);
    });
  }
  return Object.freeze({fromRequest,withBoundOwnerState});
}
