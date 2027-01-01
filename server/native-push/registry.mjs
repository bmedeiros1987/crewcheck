import crypto from 'node:crypto';

// Enrollment and delivery primitives stay unmounted and OFF. Only the
// deletion-only helper joins the existing canonical account erasure transaction.
export const NATIVE_REGISTRY_ENABLED = false;
export const NATIVE_PROJECT = 'api-project-627296893301';
export const NATIVE_PACKAGE = 'com.crewcheck.app';
// Explicit, unmounted bridge to the existing platform adapter. It acquires no
// connection until a registry operation starts and never chooses a DB or key.
// Only this module's fixed SQL is translated; canonical deletion receives the
// original platform client on the same transaction, not another pool/connection.
const NATIVE_PLATFORM_STATEMENTS = new Set([
    'INSERT INTO crewcheck_telegram_state (state_key,payload,updated_at) VALUES(?,?,NOW(3)) ON DUPLICATE KEY UPDATE state_key=state_key',
    'SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE',
    'UPDATE crewcheck_telegram_state SET payload=?,updated_at=NOW(3) WHERE state_key=?',
    'SELECT public_id FROM crewcheck_platform_profiles WHERE email=? FOR UPDATE',
    'SELECT must_change_password AS session_must_change_password FROM crewcheck_platform_accounts WHERE email=? FOR UPDATE',
    'DELETE FROM crewcheck_telegram_state WHERE state_key=?',
    'SELECT state_key,payload FROM crewcheck_telegram_state WHERE state_key LIKE ? ORDER BY state_key FOR UPDATE',
  ]);
// The platform bridge and the deletion-only borrowed transaction share the
// exact same fixed statement set. SQL cannot be supplied by the request.
async function queryPlatformNativeStatement(client,sql,params=[]) {
  if(!NATIVE_PLATFORM_STATEMENTS.has(sql)||!Array.isArray(params))fail('NATIVE_PLATFORM_SQL_INVALID',503);
  let count=0;const prepared=sql.replace(/\?/g,()=>'$'+(++count));
  if(count!==params.length)fail('NATIVE_PLATFORM_SQL_INVALID',503);
  const result=await client.query(prepared,params);
  if(!result||!Array.isArray(result.rows))fail('NATIVE_PLATFORM_RESULT_INVALID',503);
  return [result.rows];
}
export function createNativeRegistryPlatformAdapter(platformDb,{requireCurrentCredential=false}={}) {
  if(typeof requireCurrentCredential!=='boolean')fail('NATIVE_PLATFORM_DB_REQUIRED',503);
  if (platformDb?.dialect !== 'mysql' || typeof platformDb.connect !== 'function') fail('NATIVE_PLATFORM_DB_REQUIRED',503);
  const owned = new WeakMap();
  const registryDb = {async getConnection() {
    const client = await platformDb.connect();
    if (!client || typeof client.query !== 'function' || typeof client.release !== 'function' || typeof client.discard !== 'function') {
      if(typeof client?.release==='function')client.release();fail('NATIVE_PLATFORM_CONNECTION_INVALID',503);
    }
    const state = {client,active:false,released:false,mustDiscard:false};
    const live = () => {if(state.released)fail('NATIVE_PLATFORM_CONNECTION_RELEASED',503);};
    const connection = {
      async beginTransaction(){live();if(state.active)fail('NATIVE_PLATFORM_TRANSACTION_INVALID',503);try{await client.query('BEGIN');state.active=true;}catch(error){state.mustDiscard=true;throw error;}},
      async query(sql,params=[]) {
        live();if(!state.active)fail('NATIVE_PLATFORM_TRANSACTION_REQUIRED',503);
        const result=await queryPlatformNativeStatement(client,sql,params);
        if(requireCurrentCredential&&sql==='SELECT public_id FROM crewcheck_platform_profiles WHERE email=? FOR UPDATE'&&result[0].length===1){
          // The canonical profile lock is acquired first, the account
          // credential row second, on this same transaction/connection.
          // Alias keeps the MySQL adapter from coercing unknown to false.
          const [accounts]=await queryPlatformNativeStatement(client,'SELECT must_change_password AS session_must_change_password FROM crewcheck_platform_accounts WHERE email=? FOR UPDATE',params);
          if(accounts.length!==1||![false,0].includes(accounts[0].session_must_change_password))fail('NATIVE_AUTH_REQUIRED',401);
        }
        return result;
      },
      async commit(){live();if(!state.active)fail('NATIVE_PLATFORM_TRANSACTION_REQUIRED',503);await client.query('COMMIT');state.active=false;},
      async rollback(){live();try{await client.query('ROLLBACK');state.active=false;}catch(error){state.mustDiscard=true;throw error;}},
      release(){if(!state.released){state.released=true;owned.delete(connection);if(state.active||state.mustDiscard)client.discard();else client.release();}},
    };
    owned.set(connection,state);return connection;
  }};
  return {registryDb,canonicalDeletion(callback) {
    if(typeof callback!=='function')fail('NATIVE_DELETION_CALLBACK_REQUIRED',503);
    return async connection=>{
      const state=owned.get(connection);
      if(!state||!state.active||state.released)fail('NATIVE_PLATFORM_TRANSACTION_REQUIRED',503);
      return callback(state.client);
    };
  }};
}
const PREFIX = 'crewcheck-native-push:';
const fail = (code, status = 409) => { throw Object.assign(new Error(code), { code, status }); };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{8,160}$/.test(value);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const bindingPrefix = identity => PREFIX + 'binding:' + digest(identity.ownerId) + ':';
const deliveryPrefix = identity => PREFIX + 'outbox:' + digest(identity.ownerId) + ':';
export const nativeBindingKey = (identity, installationId) => bindingPrefix(identity) + digest(installationId);
export const validNativeDeliveryId = value => typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const tokenKey = tokenHash => PREFIX + 'token:' + tokenHash;
function identityChecked(identity) {
  if (!id(identity?.ownerId) || typeof identity.email !== 'string' || identity.email.length > 254 || !identity.email.includes('@')) fail('NATIVE_IDENTITY_REQUIRED', 401);
}
// Canonical erasure is authorized by the verified platform generation and
// its locked row, not enrollment identifier rules. Profiles.public_id is
// VARCHAR(24) NOT NULL (unique), without an enrollment minimum of 8.
// Do not normalize/coerce IDs: exact row equality and the UTF-8 digest own
// the namespace, including older short identifiers. Reject malformed IDs.
function canonicalErasureIdentityChecked(identity) {
  const ownerId=identity?.ownerId,email=identity?.email;
  if (typeof ownerId!=='string' || !ownerId.isWellFormed() || [...ownerId].length<1 || [...ownerId].length>24
      || /[\p{White_Space}\p{Cc}\p{Cf}\p{Cs}]/u.test(ownerId)
      || typeof email!=='string' || email.length>254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    fail('NATIVE_IDENTITY_REQUIRED',401);
}
function checked(input) {
  identityChecked(input?.identity);
  if (!id(input.installationId) || !id(input.mutationId) || !integer(input.expectedRevision)
      || !integer(input.expectedConsentRevision) || !integer(input.generation) || input.generation < 1
      || !integer(input.tokenRevision) || input.tokenRevision < 1
      || input.project !== NATIVE_PROJECT || input.package !== NATIVE_PACKAGE
      || !['register','rotate','revoke'].includes(input.action)) fail('NATIVE_INVALID_MUTATION', 400);
  if (input.ownerHint !== undefined && input.ownerHint !== input.identity.ownerId) fail('NATIVE_OWNER_HINT_MISMATCH', 401);
  if (input.action !== 'revoke' && (typeof input.token !== 'string' || input.token.length < 20 || input.token.length > 4096 || /[\x00-\x20\x7f]/.test(input.token))) fail('NATIVE_INVALID_TOKEN', 400);
  const tokenHash = input.action === 'revoke' ? null : digest(input.token);
  const fingerprint = digest(JSON.stringify([input.action,input.installationId,input.expectedRevision,input.expectedConsentRevision,input.generation,input.tokenRevision,input.consent === true,tokenHash]));
  return { ...input, tokenHash, fingerprint };
}
function bindingChecked(value, input) {
  if (value === null || value === undefined) return;
  if (typeof value !== 'object' || Array.isArray(value) || value.schema !== 1 || value.ownerId !== input.identity.ownerId || value.email !== input.identity.email
      || value.installationId !== input.installationId || !integer(value.revision)
      || !integer(value.consentRevision) || !integer(value.generation) || !integer(value.tokenRevision)
      || typeof value.active !== 'boolean' || value.revision < 1 || value.consentRevision < 1 || value.generation < 1 || value.tokenRevision < 1
      || !id(value.lastMutationId) || !/^[a-f0-9]{64}$/.test(value.lastFingerprint)
      || (value.active && !/^[a-f0-9]{64}$/.test(value.tokenHash))
      || (!value.active && (value.tokenHash !== null || value.sealedToken !== null))) fail('NATIVE_REGISTRY_STATE_INVALID', 503);
}
export function nativeMutationPlan(previous, input, now) {
  input = checked(input); bindingChecked(previous, input);
  if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) fail('NATIVE_CLOCK_REQUIRED', 503);
  if (previous?.lastMutationId === input.mutationId) {
    if (previous.lastFingerprint !== input.fingerprint) fail('NATIVE_MUTATION_REUSED');
    return { previous, next: previous, duplicate: true };
  }
  if ((previous?.revision || 0) !== input.expectedRevision || (previous?.consentRevision || 0) !== input.expectedConsentRevision) fail('NATIVE_REVISION_CHANGED');
  if (previous && (input.generation < previous.generation || (input.generation === previous.generation && input.tokenRevision < previous.tokenRevision))) fail('NATIVE_STALE_GENERATION');
  if (previous && !previous.active && input.action !== 'revoke' && input.generation <= previous.generation) fail('NATIVE_GENERATION_REVOKED');
  if (previous?.active && input.action !== 'revoke' && input.generation === previous.generation
      && input.tokenRevision === previous.tokenRevision && input.tokenHash !== previous.tokenHash) fail('NATIVE_TOKEN_VERSION_REUSED');
  if (input.action === 'rotate' && (!previous?.active || input.generation !== previous.generation || input.tokenRevision <= previous.tokenRevision)) fail('NATIVE_ROTATION_STALE');
  if (input.action === 'register' && input.consent !== true) fail('NATIVE_EXPLICIT_CONSENT_REQUIRED', 400);
  const active = input.action !== 'revoke';
  const next = {
    schema: 1, ownerId: input.identity.ownerId, email: input.identity.email, installationId: input.installationId,
    revision: input.expectedRevision + 1,
    consentRevision: input.expectedConsentRevision + (input.action === 'rotate' ? 0 : 1),
    generation: input.generation, tokenRevision: input.tokenRevision,
    active, tokenHash: active ? input.tokenHash : null, sealedToken: null,
    lastMutationId: input.mutationId, lastFingerprint: input.fingerprint, updatedAt: new Date(now).toISOString(),
  };
  return { previous, next, duplicate: false };
}
function summary(record, duplicate = false) {
  return { installationId: record.installationId, revision: record.revision, consentRevision: record.consentRevision,
    generation: record.generation, tokenRevision: record.tokenRevision, active: record.active, duplicate,
    registryConfirmed: true, received: null };
}
function envelopeChecked(value) {
  const decode = (v, n) => typeof v === 'string' && /^[A-Za-z0-9_-]+$/.test(v) && Buffer.from(v,'base64url').length === n && Buffer.from(v,'base64url').toString('base64url') === v;
  if (!value || value.format !== 'native-token-aes256gcm-v1' || !decode(value.iv,12) || !decode(value.tag,16)
      || typeof value.ciphertext !== 'string' || !/^[A-Za-z0-9_-]{20,6000}$/.test(value.ciphertext)
      || Buffer.from(value.ciphertext,'base64url').toString('base64url') !== value.ciphertext
      || Buffer.from(value.ciphertext,'base64url').length < 20 || Buffer.from(value.ciphertext,'base64url').length > 4096
      || Object.keys(value).some(k => !['format','iv','tag','ciphertext'].includes(k))) fail('NATIVE_PROTECTION_INVALID', 503);
  return value;
}
function parse(value) {
  if (value === null || value === undefined) return null;
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    if (parsed !== null && (typeof parsed !== 'object' || Array.isArray(parsed))) fail('NATIVE_REGISTRY_STATE_INVALID',503);
    return parsed;
  } catch { fail('NATIVE_REGISTRY_STATE_INVALID',503); }
}
async function lockState(connection, key) {
  await connection.query('INSERT INTO crewcheck_telegram_state (state_key,payload,updated_at) VALUES(?,?,NOW(3)) ON DUPLICATE KEY UPDATE state_key=state_key',[key,'null']);
  return readLockedState(connection,key);
}
async function readLockedState(connection, key) {
  const [rows] = await connection.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE',[key]);
  return parse(rows[0]?.payload);
}
async function write(connection, key, value) {
  await connection.query('UPDATE crewcheck_telegram_state SET payload=?,updated_at=NOW(3) WHERE state_key=?',[JSON.stringify(value),key]);
}
async function lockIdentity(connection, identity) {
  const [rows] = await connection.query('SELECT public_id FROM crewcheck_platform_profiles WHERE email=? FOR UPDATE',[identity.email]);
  if (rows[0]?.public_id !== identity.ownerId) fail('NATIVE_SESSION_REVOKED',401);
}
function storedBindingChecked(record, input) {
  bindingChecked(record,input);
  if (record?.active) { try { envelopeChecked(record.sealedToken); } catch { fail('NATIVE_REGISTRY_STATE_INVALID',503); } }
}
function claimChecked(claim) {
  if (claim !== null && claim !== undefined && (typeof claim !== 'object' || Array.isArray(claim) || claim.schema !== 1 || typeof claim.active !== 'boolean' || typeof claim.bindingKey !== 'string' || !claim.bindingKey.startsWith(PREFIX+'binding:') || claim.bindingKey.length > 190 || !integer(claim.revision) || claim.revision < 1)) fail('NATIVE_TOKEN_CLAIM_INVALID',503);
}
async function verifyActiveClaim(connection, bindingKey, record) {
  if (!record?.active) return;
  const [rows] = await connection.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE',[tokenKey(record.tokenHash)]);
  const claim = parse(rows[0]?.payload); claimChecked(claim);
  if (!claim?.active || claim.bindingKey !== bindingKey || claim.revision !== record.revision) fail('NATIVE_TOKEN_CLAIM_CHANGED');
}
function tokenContext(record) {
  return JSON.stringify([NATIVE_PROJECT,NATIVE_PACKAGE,record.ownerId,record.installationId,record.revision,record.generation,record.tokenRevision,record.consentRevision]);
}

// Trusted queue callers only. Keep the same profile, binding and token-claim
// locks as registration/revocation, followed by the scoped outbox row.
export async function withNativeDeliveryState(db, {identity, installationId, eventKey}, work, canEnqueue = () => false) {
  identityChecked(identity);
  if (!id(installationId) || !id(eventKey)) fail('NATIVE_INVALID_DELIVERY',400);
  const bindingKey = nativeBindingKey(identity,installationId);
  const jobKey = deliveryPrefix(identity) + digest(JSON.stringify([installationId,eventKey]));
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    await lockIdentity(connection,identity);
    const binding = await readLockedState(connection,bindingKey);
    storedBindingChecked(binding,{identity,installationId});
    await verifyActiveClaim(connection,bindingKey,binding);
    // Upsert before locking a missing key during enqueue. Reading a missing
    // row FOR UPDATE before inserting can deadlock concurrent InnoDB enqueues.
    const allowCreate = binding?.active === true && canEnqueue() === true;
    const job = allowCreate ? await lockState(connection,jobKey) : await readLockedState(connection,jobKey);
    const result = await work({binding,job,allowCreate,readSourceState: key => readLockedState(connection,key),async save(value) {
      if (job === null && !allowCreate) fail('NATIVE_INVALID_DELIVERY_STATE',503);
      await write(connection,jobKey,value);
    },async retireUnregisteredToken(token,now) {
      // Called only with a positively identified provider UNREGISTERED outcome
      // while the exact binding and token claim remain locked. Recheck the
      // digest; no caller can retire a newly rotated or other owner's token.
      if (!binding?.active || typeof token !== 'string' || digest(token) !== binding.tokenHash
        || !Number.isSafeInteger(now) || !Number.isFinite(new Date(now).getTime())) fail('NATIVE_TOKEN_CLAIM_CHANGED');
      await verifyActiveClaim(connection,bindingKey,binding);
      await connection.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?',[tokenKey(binding.tokenHash)]);
      await write(connection,bindingKey,{...binding,revision:binding.revision+1,active:false,tokenHash:null,sealedToken:null,
        updatedAt:new Date(now).toISOString()});
      // No automatic reconsent or re-registration; fresh owner consent and
      // an advanced generation are required by the existing mutation plan.
    },openToken(protection) {
      if (!binding?.active || typeof protection?.open !== 'function') fail('NATIVE_PROTECTION_REQUIRED',503);
      try {
        const token = protection.open(binding.sealedToken,tokenContext(binding));
        if (typeof token !== 'string' || digest(token) !== binding.tokenHash) fail('NATIVE_PROTECTION_FAILED',503);
        return token;
      } catch { fail('NATIVE_PROTECTION_FAILED',503); }
    }});
    await connection.commit();
    return result;
  } catch(error) { await connection.rollback(); throw error; } finally { connection.release(); }
}
// No table creation, ambient credential/key lookup, transport or retry after an
// uncertain commit. The caller must reconcile by mutationId after an unknown ACK.
export async function mutateNativeInstallation(db, raw, { protection, now = Date.now() } = {}) {
  const input = checked(raw);
  if (input.action !== 'revoke' && typeof protection?.seal !== 'function') fail('NATIVE_PROTECTION_REQUIRED',503);
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction(); await lockIdentity(connection,input.identity);
    const bindingKey = nativeBindingKey(input.identity,input.installationId);
    const previous = await lockState(connection,bindingKey);
    storedBindingChecked(previous,input);
    const plan = nativeMutationPlan(previous,input,now);
    if (plan.duplicate) { await verifyActiveClaim(connection,bindingKey,plan.next); await connection.commit(); return summary(plan.next,true); }
    const keys = [...new Set([previous?.tokenHash,input.tokenHash].filter(Boolean).map(tokenKey))].sort();
    const claims = new Map();
    for (const key of keys) { const claim = await lockState(connection,key); claimChecked(claim); claims.set(key,claim); }
    if (input.tokenHash) {
      const claim = claims.get(tokenKey(input.tokenHash));
      // Reassignment requires confirmed revocation first; never silently steal
      // a token from another active owner/installation.
      if (claim?.active && claim.bindingKey !== bindingKey) fail('NATIVE_TOKEN_ALREADY_BOUND');
    }
    if (previous?.active && previous.tokenHash) {
      const key = tokenKey(previous.tokenHash), claim = claims.get(key);
      if (!claim?.active || claim.bindingKey !== bindingKey || claim.revision !== previous.revision) fail('NATIVE_TOKEN_CLAIM_CHANGED');
      if (previous.tokenHash !== input.tokenHash) await connection.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?',[key]);
    }
    if (plan.next.active) {
      // Trusted, explicitly authorized protection adapter only. No fallback to
      // Web Push key or platform room helper (which truncates input to80 chars).
      try { plan.next.sealedToken = envelopeChecked(protection.seal(input.token,tokenContext(plan.next))); }
      catch { fail('NATIVE_PROTECTION_FAILED',503); }
      await write(connection,tokenKey(input.tokenHash),{schema:1,bindingKey,active:true,revision:plan.next.revision});
    }
    await write(connection,bindingKey,plan.next); await connection.commit(); return summary(plan.next);
  } catch (error) { await connection.rollback(); throw error; } finally { connection.release(); }
}
export async function readNativeInstallation(db, identity, installationId) {
  identityChecked(identity); if (!id(installationId)) fail('NATIVE_INVALID_INSTALLATION',400);
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction(); await lockIdentity(connection,identity);
    const [rows] = await connection.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE',[nativeBindingKey(identity,installationId)]);
    const record = parse(rows[0]?.payload); storedBindingChecked(record,{identity,installationId});
    await verifyActiveClaim(connection,nativeBindingKey(identity,installationId),record);
    await connection.commit();
    return record ? summary(record) : {installationId,revision:0,consentRevision:0,active:false,registryConfirmed:true,received:null};
  } catch(error) { await connection.rollback(); throw error; } finally { connection.release(); }
}
// Host is intentionally OFF; primitives above are never mounted by this change.
export async function nativeRegistryHost() {
  return {enabled:NATIVE_REGISTRY_ENABLED,configured:false,registryConfirmed:false,received:null};
}

// The caller owns BEGIN/COMMIT/ROLLBACK/release. Revalidate the immutable
// account generation on the same already-open transaction before deleting
// only that generation's native bindings, claims and delivery/dedup rows.
// Registration, rotation, revoke and each delivery phase use this same first
// lock; a stale worker cannot recreate a deleted generation's namespace.
async function eraseNativeRegistryOnTransaction(connection,identity) {
  // Public entrypoints validate the identity for their distinct authority before borrowing/opening a transaction.
  await lockIdentity(connection,identity);
  const prefix = bindingPrefix(identity);
  const [rows] = await connection.query('SELECT state_key,payload FROM crewcheck_telegram_state WHERE state_key LIKE ? ORDER BY state_key FOR UPDATE',[prefix+'%']);
  const records = rows.map(row => {
    const record = parse(row.payload);
    if (!record || !id(record.installationId)) fail('NATIVE_REGISTRY_STATE_INVALID',503);
    storedBindingChecked(record,{identity,installationId:record.installationId});
    if (row.state_key !== nativeBindingKey(identity,record.installationId)) fail('NATIVE_REGISTRY_STATE_INVALID',503);
    return {key:row.state_key,record};
  });
  const hashes = new Map();
  for (const entry of records) {
    if (!entry.record.active) continue; // validated tombstones have no token
    const hash = entry.record.tokenHash;
    if (hashes.has(hash)) fail('NATIVE_TOKEN_CLAIM_CHANGED');
    hashes.set(hash,entry);
  }
  // Never create a claim placeholder during deletion, and never delete a
  // different binding's (or another generation's) claim even if corrupted.
  for (const hash of [...hashes.keys()].sort()) {
    const entry = hashes.get(hash), key = tokenKey(hash);
    const claim = await readLockedState(connection,key); claimChecked(claim);
    if (!claim?.active || claim.bindingKey !== entry.key || claim.revision !== entry.record.revision)
      fail('NATIVE_TOKEN_CLAIM_CHANGED');
  }
  const outbox = deliveryPrefix(identity);
  const [deliveries] = await connection.query('SELECT state_key,payload FROM crewcheck_telegram_state WHERE state_key LIKE ? ORDER BY state_key FOR UPDATE',[outbox+'%']);
  for (const {state_key} of deliveries) {
    if (typeof state_key !== 'string' || !state_key.startsWith(outbox)
        || !/^[a-f0-9]{64}$/.test(state_key.slice(outbox.length))) fail('NATIVE_REGISTRY_STATE_INVALID',503);
  }
  for (const hash of [...hashes.keys()].sort()) await connection.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?',[tokenKey(hash)]);
  for (const {key} of records) await connection.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?',[key]);
  for (const {state_key} of deliveries) await connection.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?',[state_key]);
  return records.length;
}

// The platform account-deletion route already owns its MySQL transaction.
// Borrow only that client; no connect, begin, commit, release, enrollment,
// protection or delivery operation is exposed by this deletion-only adapter.
// This erasure is not controlled by the native registration/sender OFF flags.
export async function eraseNativeRegistryInPlatformTransaction(client,identity) {
  if(typeof client?.query!=='function')fail('NATIVE_PLATFORM_CONNECTION_INVALID',503);
  canonicalErasureIdentityChecked(identity);
  return eraseNativeRegistryOnTransaction({query:(sql,params)=>queryPlatformNativeStatement(client,sql,params)},identity);
}

// Test/standalone composition with an existing canonical SQL deletion callback.
// It owns the whole transaction itself; never nest it in the platform route.
export async function deleteNativeAccountWithRegistry(db, identity, deleteCanonicalAccount) {
  identityChecked(identity);
  if (typeof deleteCanonicalAccount !== 'function') fail('NATIVE_DELETION_CALLBACK_REQUIRED',503);
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const registryDeleted=await eraseNativeRegistryOnTransaction(connection,identity);
    await deleteCanonicalAccount(connection);
    const [remaining] = await connection.query('SELECT public_id FROM crewcheck_platform_profiles WHERE email=? FOR UPDATE',[identity.email]);
    if (remaining.length) fail('NATIVE_ACCOUNT_DELETION_NOT_CONFIRMED',503);
    await connection.commit(); return {registryDeleted,registryConfirmed:true,received:null};
  } catch(error) { await connection.rollback(); throw error; } finally { connection.release(); }
}
