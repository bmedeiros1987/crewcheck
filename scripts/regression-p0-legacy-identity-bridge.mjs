import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// #399 legacy identity bridge (v14.4.00) + artifact-canonical reset consumption
// (v14.4.01): a legacy crewcheck_users row with no current
// crewcheck_platform_profiles/accounts row must never get a modern account
// created just because its email matches - the modern identity is only ever
// materialized after the user proves possession of that email through the SAME
// single-use code flow already used for every other password reset
// (requestReset()/resetPassword()). This regression never runs the real roster
// recovery; ownership of any legacy roster is preserved purely because this bridge
// never references crewcheck_rosters/crewcheck_platform_rosters at all.
//
// v14.4.01 fixes a real production E2E failure: requestReset() issues the
// canonical code via issueAuthArtifact() into crewcheck_platform_auth_artifacts
// (since v14.3.99), but resetPassword() kept validating exclusively against the
// OLDER crewcheck_platform_password_resets/resetHash() pair - two sources of
// truth for the same code, with the canonical artifact never actually consumed.
// resetPassword() now calls consumeAuthArtifact() (extended with the same
// optional connection-sharing issueAuthArtifact() already had) inside the SAME
// transaction that locks profiles/accounts and creates the identity;
// password_resets is still marked used_at afterward for compatibility only.
//
// Static guards below prove the *shape* of the materialized code. Because this
// slice can - for the first time - create crewcheck_platform_profiles/accounts for
// a legacy-only identity, and because a reset can now fail AFTER a successful
// artifact consume, shape alone isn't enough: the dynamic harness further down
// actually EXECUTES the real materialized requestReset()/resetPassword()/login()/
// consumeAuthArtifact(), against a stateful mock DB with real per-email row-locking
// AND real transactional rollback (a snapshot/restore of the mutated state, not
// just a lock release), to prove the end-to-end behavior (issuance, invalid/
// expired code, valid consumption, single-use, real concurrent interleaving,
// rollback-safe non-consumption on a later failure, and post-recovery login).

const source = fs.readFileSync('server/v139/auth.mjs', 'utf8').replace(/\r\n/g, '\n');

function extractFunction(name) {
  // "function NAME(" is a substring of "async function NAME(" too, so this one
  // marker locates both - but the slice must still start at "async " or an
  // extracted async function's internal await calls become a syntax error. The
  // parameter list is skipped via paren-depth tracking BEFORE searching for the
  // body's opening brace, because a destructured parameter (e.g. issueAuthArtifact's
  // `{ email, purpose, ... }`) contains its own `{` that would otherwise be
  // mistaken for the function body.
  const marker = `function ${name}(`;
  let start = source.indexOf(marker);
  assert.ok(start >= 0, `${name}() não encontrada em server/v139/auth.mjs`);
  if (source.slice(Math.max(0, start - 6), start) === 'async ') start -= 6;
  const parenOpen = source.indexOf('(', start);
  let parenDepth = 0;
  let parenClose = -1;
  for (let i = parenOpen; i < source.length; i += 1) {
    if (source[i] === '(') parenDepth += 1;
    else if (source[i] === ')') {
      parenDepth -= 1;
      if (parenDepth === 0) { parenClose = i; break; }
    }
  }
  const braceOpen = source.indexOf('{', parenClose);
  let depth = 0;
  for (let i = braceOpen; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`${name}() nunca fecha`);
}

function extractConst(name) {
  const marker = `const ${name} = `;
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `${name} não encontrada em server/v139/auth.mjs`);
  const valueStart = start + marker.length;
  const first = source[valueStart];
  let end;
  if (first === '[' || first === '{' || source.startsWith('new Set(', valueStart)) {
    const openIdx = (first === '[' || first === '{') ? valueStart : source.indexOf('(', valueStart);
    const openChar = source[openIdx];
    const closeChar = openChar === '[' ? ']' : openChar === '{' ? '}' : ')';
    let depth = 0;
    for (let i = openIdx; i < source.length; i += 1) {
      if (source[i] === openChar) depth += 1;
      else if (source[i] === closeChar) {
        depth -= 1;
        if (depth === 0) {
          end = source.indexOf(';', i) + 1;
          break;
        }
      }
    }
  } else if (first === "'" || first === '"') {
    let i = valueStart + 1;
    while (source[i] !== first) i += 1;
    end = source.indexOf(';', i) + 1;
  } else {
    throw new Error(`formato de const não suportado para ${name}`);
  }
  assert.ok(end > start, `${name} nunca fecha`);
  return source.slice(start, end);
}

const legacyIdentityExistsSrc = extractFunction('legacyIdentityExists');
const requestResetSrc = extractFunction('requestReset');
const resetPasswordSrc = extractFunction('resetPassword');
const loginSrc = extractFunction('login');
const consumeAuthArtifactSrc = extractFunction('consumeAuthArtifact');

// ============================================================================
// Guards estáticos (forma do código materializado)
// ============================================================================

// --- Regra 1: nunca criar conta/profile moderno só por achar o e-mail na tabela
// legada - requestReset() só pode emitir o código, nunca escrever identidade. ------
assert.doesNotMatch(
  requestResetSrc,
  /INSERT INTO crewcheck_platform_accounts|INSERT INTO crewcheck_platform_profiles|ensureProfile\(/,
  'requestReset() nunca pode criar profile/account - a criação só pode acontecer em resetPassword(), após consumo válido do código',
);

// legacyIdentityExists() é puramente estrutural: nunca lê segredo, nunca retorna uma
// linha individual (só contagens/metadado de schema), e falha fechado (false) em
// ambiguidade ou erro - nunca lançando para dentro de requestReset()/resetPassword().
for (const forbidden of ['password_hash', 'password_salt']) {
  assert.doesNotMatch(legacyIdentityExistsSrc, new RegExp(forbidden, 'i'), `legacyIdentityExists() nunca pode referenciar "${forbidden}"`);
}
assert.doesNotMatch(
  legacyIdentityExistsSrc,
  /SELECT\s+(?!TABLE_NAME|COLUMN_NAME|COUNT)/i,
  'legacyIdentityExists() só pode retornar contagens ou metadado de schema, nunca uma linha individual do usuário legado',
);
assert.match(legacyIdentityExistsSrc, /catch\s*\{\s*return false;\s*\}/, 'qualquer erro (ex.: mismatch de collation) deve falhar fechado retornando false, nunca lançar');
assert.ok(legacyIdentityExistsSrc.includes('=== 1'), 'só exatamente uma linha legada correspondente pode habilitar a ponte - ambiguidade (>1) deve falhar fechado');

// Os dois gates de requestReset() devem dobrar a nova elegibilidade na MESMA
// condição que já governa a resposta genérica não-enumerável - nunca um novo formato
// de resposta que vazasse a diferença entre "não existe" e "existe mas é legado".
assert.ok(
  requestResetSrc.includes('const legacyBridgeEligible = !profiles[0] && !accounts[0] && !isAdminEmail(email) && await legacyIdentityExists(db, email);'),
  'gate inicial deve computar legacyBridgeEligible a partir do e-mail já normalizado (safeEmail)',
);
assert.ok(
  requestResetSrc.includes('if (!profiles[0] && !accounts[0] && !isAdminEmail(email) && !legacyBridgeEligible) return sendJson(res, 200, generic);'),
  'gate inicial deve continuar retornando a MESMA resposta genérica quando não elegível',
);
assert.ok(
  requestResetSrc.includes('const lockedLegacyEligible = !lockedProfiles[0] && !lockedAccounts[0] && !isAdminEmail(email) && await legacyIdentityExists(connection, email);') && requestResetSrc.includes('if (!lockedProfiles[0] && !lockedAccounts[0] && !lockedLegacyEligible) {'),
  'gate transacional (sob FOR UPDATE) deve considerar legacyBridgeEligible antes de decidir emitir o código',
);

assert.ok(
  resetPasswordSrc.includes('const legacyBridgeEligible = !lockedProfiles[0] && !lockedAccounts[0] && await legacyIdentityExists(connection, email);'),
  'gate de consumo deve computar legacyBridgeEligible sob o mesmo lock transacional dos profiles/accounts',
);
assert.ok(
  resetPasswordSrc.includes('if (!lockedProfiles[0] && !lockedAccounts[0] && !legacyBridgeEligible) {'),
  'código não pode ser consumido se não houver identidade atual NEM ponte legada elegível',
);

// --- v14.4.01: resetPassword() não pode mais decidir autenticação usando
// resetHash()/reset.code_hash - a fonte canônica agora é exclusivamente
// consumeAuthArtifact() (crewcheck_platform_auth_artifacts). Nenhum fallback que
// aceite o código só porque ele existe na tabela antiga de password_resets. ---------
assert.doesNotMatch(
  resetPasswordSrc,
  /resetHash\(|reset\.code_hash/,
  'resetPassword() não pode mais usar resetHash()/reset.code_hash para decidir autenticação - isso reintroduziria a tabela antiga como fonte de verdade',
);
assert.ok(
  resetPasswordSrc.includes("await consumeAuthArtifact(db, { purpose: 'password_reset', email, code, resetScope, connection })"),
  "resetPassword() deve consumir o artifact canônico via consumeAuthArtifact(db, { purpose: 'password_reset', email, code, resetScope, connection }), passando sua própria conexão/transação",
);

// --- Regra 3: só materializa o profile DEPOIS do consumo do artifact canônico, e
// só cria a account DEPOIS do profile - ordem no texto prova a ordem de execução,
// já que é tudo sequencial dentro da mesma função/transação. ------------------------
const consumePointIndex = resetPasswordSrc.indexOf("await consumeAuthArtifact(db, { purpose: 'password_reset'");
const profileMaterializationIndex = resetPasswordSrc.indexOf('ensureProfile(connection, email)');
const accountInsertIndex = resetPasswordSrc.indexOf('INSERT INTO crewcheck_platform_accounts');
const consumeIndex = resetPasswordSrc.indexOf('used_at=CURRENT_TIMESTAMP(3) WHERE email=? AND used_at IS NULL');
assert.ok(consumePointIndex >= 0, 'resetPassword() deve consumir o artifact canônico antes de qualquer escrita de identidade');
assert.ok(profileMaterializationIndex > consumePointIndex, 'ensureProfile() só pode ser chamado depois do consumo do artifact - nunca antes');
assert.ok(profileMaterializationIndex < accountInsertIndex, 'o profile deve existir antes do INSERT/UPSERT da account, para nunca duplicar identidade');
assert.ok(accountInsertIndex < consumeIndex, 'a marcação de compatibilidade em password_resets (used_at) só pode acontecer depois que a conta já foi criada/atualizada com sucesso - tudo na mesma transação atômica, num único commit');
assert.ok(
  resetPasswordSrc.includes('if (!lockedProfiles[0]) {\n      await ensureProfile(connection, email);\n    }'),
  'profile só deve ser materializado quando ainda não existir sob o mesmo lock - nunca duplicado',
);
assert.ok(
  resetPasswordSrc.includes('if (!consumed.ok) {\n      // No identity writes have happened yet; persist a failed-code attempt.\n      // Rolling back here would let the HTTP caller bypass the five-attempt cap.\n      await connection.commit();\n      return sendJson(res, 400, { ok: false, message: \'Código inválido ou expirado. Solicite outro.\' });\n    }'),
  'falha no consumo deve persistir a tentativa, sem escrita de identidade, e retornar a MESMA mensagem pública de sempre - sem novo formato de resposta e sem fallback',
);

// must_change_password=0 preservado - a senha definida na recuperação já é a senha
// definitiva, nunca um placeholder pendente de troca.
assert.ok(
  resetPasswordSrc.includes('ON DUPLICATE KEY UPDATE password_hash=VALUES(password_hash),password_salt=VALUES(password_salt),must_change_password=0'),
  'senha recuperada nunca pode deixar must_change_password pendente',
);

// Single-use / concorrência: os locks de identidade (profiles/accounts) e o lock
// próprio de crewcheck_platform_auth_artifacts (dentro de consumeAuthArtifact, sob
// a MESMA transação/conexão) continuam garantindo no máximo uma identidade final -
// a troca de fonte de verdade não enfraquece a trava transacional, só move ONDE
// ela mora.
for (const lock of [
  "SELECT email,public_id FROM crewcheck_platform_profiles WHERE email=? LIMIT 1 FOR UPDATE",
  "SELECT email,password_hash,password_salt FROM crewcheck_platform_accounts WHERE email=? LIMIT 1 FOR UPDATE",
]) assert.ok(resetPasswordSrc.includes(lock), `trava transacional ausente em resetPassword(): ${lock}`);
assert.ok(
  consumeAuthArtifactSrc.includes('FROM crewcheck_platform_auth_artifacts WHERE') && consumeAuthArtifactSrc.includes('FOR UPDATE'),
  'consumeAuthArtifact() deve continuar travando a própria linha do artifact com FOR UPDATE, mesmo compartilhando conexão',
);
assert.ok(
  resetPasswordSrc.includes("UPDATE crewcheck_platform_password_resets SET used_at=CURRENT_TIMESTAMP(3) WHERE email=? AND used_at IS NULL"),
  'password_resets ainda deve ser marcado como usado - só não é mais lido para decidir nada (compatibilidade/observabilidade apenas)',
);

// --- consumeAuthArtifact(): connection-sharing no MESMO padrão de
// issueAuthArtifact() - nunca abre conexão própria, nunca gerencia a transação,
// quando recebe uma conexão externa. --------------------------------------------
assert.ok(
  consumeAuthArtifactSrc.includes("connection: providedConnection = null }) {"),
  'consumeAuthArtifact() deve aceitar connection opcional, no mesmo padrão de issueAuthArtifact()',
);
assert.ok(consumeAuthArtifactSrc.includes('const ownsConnection = !providedConnection;'), 'deve seguir o padrão ownsConnection já estabelecido por issueAuthArtifact()');
assert.ok(consumeAuthArtifactSrc.includes('const connection = providedConnection || await db.getConnection();'), 'nunca pode abrir uma nova conexão quando uma é fornecida');
for (const guarded of [
  'if (ownsConnection) await connection.beginTransaction();',
  'if (ownsConnection) await connection.rollback();',
  'if (ownsConnection && !discard) connection.release();',
]) {
  assert.ok(consumeAuthArtifactSrc.includes(guarded), `consumeAuthArtifact() deve guardar "${guarded}" - nunca gerenciar a transação/conexão quando recebe uma conexão externa`);
}
assert.ok(
  consumeAuthArtifactSrc.includes('if (ownsConnection) {\n      try { await connection.rollback(); }\n      catch { discard = true; connection.destroy(); }'),
  'o rollback no catch também deve ser guardado por ownsConnection',
);
const commitGuardCount = (consumeAuthArtifactSrc.match(/if \(ownsConnection\) await connection\.commit\(\);/g) || []).length;
assert.equal(commitGuardCount, 2, 'os DOIS pontos de commit (código errado com attempts incrementado, e sucesso) devem estar guardados por ownsConnection - nenhum commit por conta própria quando a conexão é do chamador');

// Ownership de roster preservado: a ponte não pode, em nenhuma circunstância,
// referenciar tabelas de roster (legado ou moderno) - preservado estruturalmente
// por nunca ser alcançável a partir deste código.
for (const [name, src] of [
  ['legacyIdentityExists', legacyIdentityExistsSrc],
  ['requestReset', requestResetSrc],
  ['resetPassword', resetPasswordSrc],
  ['consumeAuthArtifact', consumeAuthArtifactSrc],
]) {
  assert.doesNotMatch(src, /crewcheck_rosters|crewcheck_platform_rosters/, `${name}() nunca pode tocar tabelas de roster - ownership é preservado por nunca ser alcançado`);
}

// login() não pode ganhar nenhuma lógica especial para a ponte legada - a conta
// recuperada deve se comportar exatamente como qualquer conta normal (must_change_
// password=0), permitindo dois logins consecutivos sem pedir nova troca de senha.
assert.doesNotMatch(
  loginSrc,
  /legacyIdentityExists|legacyBridgeEligible/,
  'login() não pode ter lógica especial para a ponte legada - deve tratar a identidade recuperada como qualquer conta normal',
);

// Nunca logar segredo/código/e-mail completo - mesma convenção já usada no restante
// do arquivo (console.info() de metadado é aceitável, console.log/warn/error com
// code/token/email não é).
for (const [name, src] of [
  ['requestReset', requestResetSrc],
  ['resetPassword', resetPasswordSrc],
  ['legacyIdentityExists', legacyIdentityExistsSrc],
]) {
  assert.doesNotMatch(src, /console\.(?:log|warn|error).*?(?:code|token|email)/i, `${name}() não pode logar segredo/código/e-mail`);
}
assert.doesNotMatch(resetPasswordSrc, /console\./, 'resetPassword() não deve logar nada');
assert.doesNotMatch(legacyIdentityExistsSrc, /console\./, 'legacyIdentityExists() não deve logar nada');

// ============================================================================
// Harness dinâmico: executa o código materializado REAL de requestReset(),
// resetPassword() e login() (mais suas dependências locais reais: legacyIdentity
// Exists, issueAuthArtifact, resetHash, resetMessage, passwordDigest/Matches,
// enrichCrewFunction) contra um mock de DB com estado real e locks por e-mail que
// simulam o SELECT...FOR UPDATE do MySQL/InnoDB - a mesma trava já validada em
// #417. Dependências externas (common.mjs/delivery.mjs) recebem stand-ins fiéis,
// seguindo a mesma convenção de todo o resto desta suíte (ex.:
// regression-p0-legacy-recovery-candidate.mjs).
// ============================================================================

const collationReportColumnsSrc = extractConst('LEGACY_COLLATION_REPORT_COLUMNS');
const defaultCollationSrc = extractConst('LEGACY_DEFAULT_COLLATION');
const collationReportFnSrc = extractFunction('legacyColumnCollationReport');
const resolveCollationSrc = extractFunction('resolveCommonCollation');
const collateEqSrc = extractFunction('collateEq');
const authArtifactPurposesSrc = extractConst('AUTH_ARTIFACT_PURPOSES');
const authArtifactHashSrc = extractFunction('authArtifactHash');
const resetArtifactIdentityScopeSrc = extractFunction('resetArtifactIdentityScope');
const authArtifactCodeHashSrc = extractFunction('authArtifactCodeHash');
const issueAuthArtifactSrc = extractFunction('issueAuthArtifact');
const resetHashSrc = extractFunction('resetHash');
const resetMessageSrc = extractFunction('resetMessage');
const passwordDigestSrc = extractFunction('passwordDigest');
const passwordMatchesSrc = extractFunction('passwordMatches');
const isCurrentScryptFormatSrc = extractFunction('isCurrentScryptFormat');
const loginResponseSrc = extractFunction('loginResponse');
const crewFunctionsSrc = extractConst('CREW_FUNCTIONS');
const normalizeCrewFunctionSrc = extractFunction('normalizeCrewFunction');
const ensureCrewFunctionTableSrc = extractFunction('ensureCrewFunctionTable');
const enrichCrewFunctionSrc = extractFunction('enrichCrewFunction');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewcheck-legacy-identity-bridge-'));
const tempFile = path.join(tempDir, 'legacy-identity-bridge.mjs');
try {
  const harness = `
import crypto from 'node:crypto';

${collationReportColumnsSrc}
${defaultCollationSrc}
${collationReportFnSrc}
${resolveCollationSrc}
${collateEqSrc}
${legacyIdentityExistsSrc}
${authArtifactPurposesSrc}
${authArtifactHashSrc}
${resetArtifactIdentityScopeSrc}
${authArtifactCodeHashSrc}
${issueAuthArtifactSrc}
${consumeAuthArtifactSrc}
${resetHashSrc}
${resetMessageSrc}
${passwordDigestSrc}
${passwordMatchesSrc}
${isCurrentScryptFormatSrc}
${loginResponseSrc}
${crewFunctionsSrc}
${normalizeCrewFunctionSrc}
${ensureCrewFunctionTableSrc}
${enrichCrewFunctionSrc}
${extractFunction('readCrewFunction')}
${extractFunction('withCredentialTransaction')}
${extractFunction('credentialResult')}
${extractFunction('credentialUnavailable')}
${requestResetSrc}
${resetPasswordSrc}
${loginSrc}

export { legacyIdentityExists, requestReset, resetPassword, login, passwordDigest, issueAuthArtifact, consumeAuthArtifact, authArtifactCodeHash, resetArtifactIdentityScope, authArtifactHash };

// --- Stand-ins fiéis para common.mjs/delivery.mjs (mesma convenção do resto da
// suíte - nunca importa o módulo real, para não arrastar dbPool/mysql2). ----------
function authSecret() { return 'test-secret-fixed-for-regression'; }
function safeEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  return /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email) ? email : '';
}
function cleanText(value, max) {
  return String(value || '').normalize('NFC').replace(/[\\u0000-\\u001f\\u007f]/g, ' ').replace(/\\s+/g, ' ').trim().slice(0, max);
}
let envValues = {};
export function setEnv(values) { envValues = values; }
function env(name, fallback = '') { return envValues[name] === undefined ? fallback : envValues[name]; }
function flag(name, fallback = false) {
  const value = env(name);
  if (!value) return fallback;
  return ['1', 'true', 'yes', 'sim', 'on', 'enabled'].includes(String(value).toLowerCase());
}
let adminEmails = [];
export function setAdminEmails(list) { adminEmails = list; }
function isAdminEmail(email) { return adminEmails.includes(email); }
function secureCompare(a = '', b = '') {
  try {
    const left = Buffer.from(String(a));
    const right = Buffer.from(String(b));
    return left.length > 0 && left.length === right.length && crypto.timingSafeEqual(left, right);
  } catch { return false; }
}
async function readBody(req) { return req.__body; }
function sendJson(res, status, payload) { res.__captured = { status, body: payload }; }
function issueJwt(user) { return 'jwt-test-' + user.email; }
function setAuthCookie(res, token) { res.__cookie = token; }

// ensureProfile()/userFromAccount() are imported from common.mjs in the real file.
// This is a behaviorally faithful re-implementation (check-then-insert, same shape)
// operating directly on the shared mock state, not a no-op - it must actually
// create/return a real profile row so the scenarios below can assert on it.
async function ensureProfile(dbLike, email, name = '') {
  const state = dbLike.__state;
  const existing = state.profiles.get(email);
  if (existing) return existing;
  const row = {
    email,
    public_id: 'pub_' + crypto.randomBytes(6).toString('hex'),
    display_name: cleanText(name || email.split('@')[0], 120) || 'Tripulante',
    plan: isAdminEmail(email) ? 'premium_unlimited' : 'free',
  };
  state.profiles.set(email, row);
  state.calls.push({ sql: '__MOCK_ENSURE_PROFILE_INSERT__', params: [email] });
  return row;
}
function userFromProfile(profile, email, mustChangePassword = false) {
  const admin = isAdminEmail(email);
  const plan = admin ? 'premium_unlimited' : String(profile.plan || 'free');
  return {
    id: profile.public_id,
    name: profile.display_name,
    email,
    role: admin ? 'admin' : plan,
    plan,
    premium: admin || plan !== 'free',
    admin,
    verified: true,
    mustChangePassword: Boolean(mustChangePassword),
  };
}

const mailbox = [];
export function drainMailbox() { return mailbox.splice(0); }
async function sendSystemEmail({ to, subject, text, html }) {
  const match = /Código: (\\d{6})/.exec(text || '');
  mailbox.push({ to, subject, code: match ? match[1] : null });
  return { ok: true, accepted: true, provider: 'mailersend-mock', status: 202, sendPaused: false, messageId: 'msg-test-' + mailbox.length };
}
async function telegramLink() { return null; }
async function sendTelegram() { return { ok: false }; }
async function callTelegram() { return { ok: false }; }
async function callUsageAllowed() { return { allowed: false }; }
async function consumeCallUsage() {}
function telegramToken() { return ''; }

function collationMismatchError() {
  return Object.assign(new Error('Illegal mix of collations'), { code: 'ER_CANT_AGGREGATE_2COLLATIONS' });
}

// Mutex per e-mail simulando o SELECT ... FOR UPDATE do InnoDB: a primeira query
// FOR UPDATE em crewcheck_platform_profiles dentro de uma transação adquire a
// trava; commit()/rollback() a libera. Isso reproduz a serialização real entre
// duas transações concorrentes tentando recuperar a MESMA identidade, sem precisar
// de um banco de verdade.
function createEmailMutex() {
  const chains = new Map();
  return async function lock(email) {
    const previous = chains.get(email) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    chains.set(email, previous.then(() => current));
    await previous;
    let released = false;
    return () => { if (released) return; released = true; release(); };
  };
}

export function makeDb({
  legacyEmails = [],
  collations = {},
  seedProfiles = [],
  seedAccounts = [],
  throwOn = null,
} = {}) {
  const state = {
    profiles: new Map(seedProfiles.map((row) => [row.email, row])),
    accounts: new Map(seedAccounts.map((row) => [row.email, { must_change_password: 0, ...row }])),
    passwordResets: [],
    authArtifacts: [],
    calls: [],
  };
  const calls = state.calls;
  const mutex = createEmailMutex();

  function runQuery(sql, params) {
    calls.push({ sql, params });
    if (throwOn && sql.includes(throwOn)) throw collationMismatchError();
    if (sql.includes("TABLE_NAME='crewcheck_users' LIMIT 1")) {
      return [legacyEmails.length > 0 ? [{ name: 'crewcheck_users' }] : []];
    }
    if (sql.includes("TABLE_NAME='crewcheck_users' AND COLUMN_NAME='email'")) {
      return [legacyEmails.length > 0 ? [{ name: 'email' }] : []];
    }
    if (sql.includes('information_schema.columns') && sql.includes('COLUMN_NAME=?')) {
      const [table, column] = params;
      const found = collations[\`\${table}.\${column}\`];
      return [found ? [{ charset: found.charset, collation: found.collation }] : []];
    }
    if (sql.includes('variantCount')) {
      const [target] = params;
      const count = legacyEmails.filter((e) => safeEmail(e) === safeEmail(target)).length;
      return [[{ variantCount: count }]];
    }
    if (sql.includes('SELECT * FROM crewcheck_platform_profiles WHERE email=?') || sql.includes('SELECT email,public_id FROM crewcheck_platform_profiles WHERE email=?')) {
      const row=state.profiles.get(params[0]);
      return [row ? [row] : []];
    }
    if (sql.includes('SELECT email FROM crewcheck_platform_profiles WHERE email=?')) {
      const row = state.profiles.get(params[0]);
      return [row ? [{ email: row.email }] : []];
    }
    if (sql.includes('SELECT email FROM crewcheck_platform_accounts WHERE email=?')) {
      const row = state.accounts.get(params[0]);
      return [row ? [{ email: row.email }] : []];
    }
    if (sql.includes('SELECT created_at FROM crewcheck_platform_password_resets WHERE email=?')) {
      return [[]];
    }
    // Ordem importa: a invalidação de "irmãos" do consumeAuthArtifact() (id<>?, 3
    // params) e a invalidação de artifacts anteriores do issueAuthArtifact() (2
    // params) usam a MESMA substring 'SET invalidated_at' - a mais específica
    // (id<>?) precisa ser checada primeiro.
    if (sql.includes('crewcheck_platform_auth_artifacts') && sql.includes('id<>?')) {
      const [email, purpose, excludeId] = params;
      for (const a of state.authArtifacts) {
        if (a.email === email && a.purpose === purpose && a.id !== excludeId && !a.used_at && !a.invalidated_at) a.invalidated_at = new Date();
      }
      return [{}];
    }
    if (sql.includes('crewcheck_platform_auth_artifacts') && sql.includes('SET used_at=CURRENT_TIMESTAMP(3) WHERE id=? AND used_at IS NULL AND invalidated_at IS NULL')) {
      const artifact = state.authArtifacts.find((a) => a.id === params[0]);
      if (artifact && !artifact.used_at && !artifact.invalidated_at) artifact.used_at = new Date();
      return [{}];
    }
    if (sql.includes('UPDATE crewcheck_platform_auth_artifacts SET attempts=attempts+1')) {
      const artifact = state.authArtifacts.find((a) => a.id === params[0]);
      if (artifact) artifact.attempts = (artifact.attempts || 0) + 1;
      return [{}];
    }
    if (sql.includes('SELECT * FROM crewcheck_platform_auth_artifacts WHERE')) {
      const [purpose, email] = params;
      const rows = state.authArtifacts
        .filter((a) => a.purpose === purpose && a.email === email)
        .sort((a, b) => b.created_at - a.created_at);
      return [rows.slice(0, 1)];
    }
    if (sql.includes('UPDATE crewcheck_platform_auth_artifacts') && sql.includes('SET invalidated_at')) {
      for (const artifact of state.authArtifacts) {
        if (artifact.email === params[0] && artifact.purpose === params[1] && !artifact.used_at && !artifact.invalidated_at) artifact.invalidated_at = new Date();
      }
      return [{}];
    }
    if (sql.includes('INSERT INTO crewcheck_platform_auth_artifacts')) {
      const [id, email, purpose, tokenHash, codeHash, expiresAt, correlationId] = params;
      state.authArtifacts.push({ id, email, purpose, token_hash: tokenHash, code_hash: codeHash, expires_at: expiresAt, correlation_id: correlationId, created_at: new Date(), used_at: null, invalidated_at: null, attempts: 0 });
      return [{}];
    }
    if (sql.includes('UPDATE crewcheck_platform_auth_artifacts') && sql.includes("delivery_state='accepted'")) {
      return [{}];
    }
    if (sql.includes('UPDATE crewcheck_platform_password_resets SET used_at=CURRENT_TIMESTAMP(3) WHERE email=? AND used_at IS NULL')) {
      for (const r of state.passwordResets) { if (r.email === params[0] && !r.used_at) r.used_at = new Date(); }
      return [{}];
    }
    if (sql.includes('INSERT INTO crewcheck_platform_password_resets')) {
      const [id, email, codeHash, expiresAt, channels] = params;
      state.passwordResets.push({ id, email, code_hash: codeHash, expires_at: expiresAt, used_at: null, attempts: 0, channels, created_at: new Date() });
      return [{}];
    }
    if (sql.includes('UPDATE crewcheck_platform_password_resets SET channels=?')) { return [{}]; }
    if (sql.includes('SELECT * FROM crewcheck_platform_password_resets WHERE email=? AND used_at IS NULL')) {
      const rows = state.passwordResets.filter((r) => r.email === params[0] && !r.used_at).sort((a, b) => b.created_at - a.created_at);
      return [rows.slice(0, 1)];
    }
    if (sql.includes('UPDATE crewcheck_platform_password_resets SET attempts=attempts+1')) {
      const reset = state.passwordResets.find((r) => r.id === params[0]);
      if (reset) reset.attempts = (reset.attempts || 0) + 1;
      return [{}];
    }
    if (sql.includes('INSERT INTO crewcheck_platform_accounts')) {
      const [email, hash, salt] = params;
      if (state.failAccountInsertFor && state.failAccountInsertFor === email) {
        throw new Error('SIMULATED_FAILURE_AFTER_CONSUME');
      }
      state.accounts.set(email, { email, password_hash: hash, password_salt: salt, must_change_password: 0 });
      return [{}];
    }
    if (sql.includes('SELECT * FROM crewcheck_platform_accounts WHERE email=?') || sql.includes('SELECT email,password_hash,password_salt FROM crewcheck_platform_accounts WHERE email=?')) {
      const row = state.accounts.get(params[0]);
      return [row ? [row] : []];
    }
    if (sql.includes('UPDATE crewcheck_platform_accounts SET last_login_at')) { return [{}]; }
    if (sql.includes('CREATE TABLE IF NOT EXISTS crewcheck_platform_profile_functions')) { return [{}]; }
    if (sql.includes('SELECT crew_function FROM crewcheck_platform_profile_functions')) { return [[]]; }
    throw new Error('Unexpected query in test harness: ' + sql + ' | params=' + JSON.stringify(params));
  }

  // Real transactional undo, not just a lock release: v14.4.01 can fail AFTER a
  // successful artifact consume (e.g. the account INSERT throwing), and rollback()
  // must leave the artifact genuinely un-consumed - a mock that only released the
  // mutex would let that mutation leak through. beginTransaction() itself is a
  // no-op; the snapshot is taken lazily, the moment THIS connection acquires the
  // per-email lock (i.e. right after any earlier winner has already committed and
  // released) - never earlier - so a loser's rollback in the concurrency scenario
  // restores exactly the winner's already-committed state, never wiping it out.
  function cloneState(s) {
    return {
      profiles: new Map(s.profiles),
      accounts: new Map(s.accounts),
      passwordResets: s.passwordResets.map((r) => ({ ...r })),
      authArtifacts: s.authArtifacts.map((a) => ({ ...a })),
    };
  }
  function restoreState(s, snapshot) {
    s.profiles.clear();
    for (const [k, v] of snapshot.profiles) s.profiles.set(k, v);
    s.accounts.clear();
    for (const [k, v] of snapshot.accounts) s.accounts.set(k, v);
    s.passwordResets.length = 0;
    s.passwordResets.push(...snapshot.passwordResets);
    s.authArtifacts.length = 0;
    s.authArtifacts.push(...snapshot.authArtifacts);
  }

  function makeConnection() {
    let unlock = null;
    let snapshot = null;
    return {
      __state: state,
      async beginTransaction() {},
      async query(sql, params) {
        if (sql.includes('crewcheck_platform_profiles') && sql.includes('FOR UPDATE') && !unlock) {
          unlock = await mutex(params[0]);
          snapshot = cloneState(state);
        }
        return runQuery(sql, params);
      },
      async commit() { snapshot = null; if (unlock) { unlock(); unlock = null; } },
      async rollback() { if (snapshot) { restoreState(state, snapshot); snapshot = null; } if (unlock) { unlock(); unlock = null; } },
      async release() { if (unlock) { unlock(); unlock = null; } },
    };
  }

  return {
    __state: state,
    calls,
    state,
    async query(sql, params) { return runQuery(sql, params); },
    async getConnection() { return makeConnection(); },
  };
}
`;
  fs.writeFileSync(tempFile, harness, 'utf8');
  const mod = await import(pathToFileURL(tempFile).href);

  function makeReq(bodyObj) { return { method: 'POST', __body: bodyObj }; }
  async function callRequestReset(db, email, extra = {}) {
    const req = makeReq({ email, delivery: 'email', ...extra });
    const res = {};
    await mod.requestReset(req, res, db);
    return res.__captured;
  }
  async function callResetPassword(db, email, code, password) {
    const req = makeReq({ email, code, password, confirmPassword: password });
    const res = {};
    await mod.resetPassword(req, res, db);
    return res.__captured;
  }
  async function callLogin(db, email, password) {
    const req = makeReq({ email, password });
    const res = {};
    await mod.login(req, res, db);
    return res.__captured;
  }
  async function issueCodeFor(db, email) {
    const result = await callRequestReset(db, email);
    assert.equal(result.status, 200);
    const [sent] = mod.drainMailbox();
    assert.ok(sent && /^\d{6}$/.test(sent.code || ''), 'e-mail simulado deve conter um código de 6 dígitos, exatamente como o usuário real leria');
    return sent.code;
  }

  const collations = {
    'crewcheck_users.id': { charset: 'utf8', collation: 'utf8_general_ci' },
    'crewcheck_users.email': { charset: 'utf8', collation: 'utf8_general_ci' },
    'crewcheck_rosters.user_id': { charset: 'utf8', collation: 'utf8_general_ci' },
    'crewcheck_platform_accounts.email': { charset: 'utf8mb4', collation: 'utf8mb4_unicode_ci' },
    'crewcheck_platform_profiles.email': { charset: 'utf8mb4', collation: 'utf8mb4_unicode_ci' },
  };
  // Faults in the pool-owned transaction must never return a dirty connection.
  for (const rollbackFails of [true, false]) {
    for (const operation of ['request', 'reset', 'issue', 'consume']) {
      const email = 'rollback-pool@example.com';
      const db = mod.makeDb({ seedProfiles: [{ email, public_id: 'pub-rollback' }], collations });
      const events = [];
      const queryError = new Error('synthetic query failure');
      db.getConnection = async () => ({
        async beginTransaction() { events.push('begin'); },
        async query() { events.push('query'); throw queryError; },
        async rollback() { events.push('rollback'); if (rollbackFails) throw new Error('synthetic rollback failure'); },
        release() { events.push('release'); },
        destroy() { events.push('destroy'); },
      });
      const run = {
        request: () => callRequestReset(db, email),
        reset: () => callResetPassword(db, email, '123456', 'SyntheticPassword1'),
        issue: () => mod.issueAuthArtifact(db, { email, purpose: 'email_verification' }),
        consume: () => mod.consumeAuthArtifact(db, { email, code: '123456', purpose: 'email_verification' }),
      }[operation];
      await assert.rejects(run, (error) => error === queryError);
      assert.deepEqual(events, ['begin', 'query', 'rollback', rollbackFails ? 'destroy' : 'release'], operation + ': never release after failed rollback');
    }
  }
  // Shared connections remain entirely the responsibility of the caller.
  for (const operation of ['issue', 'consume']) {
    const email = 'rollback-shared@example.com';
    const events = [];
    const queryError = new Error('synthetic shared-query failure');
    const connection = {
      async beginTransaction() { events.push('begin'); },
      async query() { events.push('query'); throw queryError; },
      async rollback() { events.push('rollback'); },
      async commit() { events.push('commit'); },
      release() { events.push('release'); },
      destroy() { events.push('destroy'); },
    };
    const db = { getConnection() { throw new Error('unexpected pool access'); } };
    const scope = mod.resetArtifactIdentityScope({ public_id: 'pub-shared' }, null, false);
    await assert.rejects(() => operation === 'issue'
      ? mod.issueAuthArtifact(db, { email, purpose: 'password_reset', resetScope: scope, connection })
      : mod.consumeAuthArtifact(db, { email, code: '123456', purpose: 'password_reset', resetScope: scope, connection }),
      (error) => error === queryError);
    assert.deepEqual(events, ['query']);
  }

  const allRuntimeCalls = [];
  const trackDb = (db) => { const origPush = db.calls.push.bind(db.calls); db.calls.push = (...args) => { allRuntimeCalls.push(...args); return origPush(...args); }; return db; };

  // ---------------------------------------------------------------------------
  // 1) legacy-only + requestReset: elegível, emite, mas NÃO cria identidade ainda.
  // ---------------------------------------------------------------------------
  {
    const target = 'soraiasaraivam@gmail.com';
    const db = trackDb(mod.makeDb({ legacyEmails: [target], collations }));
    assert.equal(await mod.legacyIdentityExists(db, target), true, 'pré-condição: exatamente uma linha crewcheck_users deve existir para o e-mail alvo');
    assert.equal(db.state.profiles.has(target), false, 'pré-condição: nenhum profile atual');
    assert.equal(db.state.accounts.has(target), false, 'pré-condição: nenhuma account atual');

    const result = await callRequestReset(db, target);
    assert.equal(result.status, 200);
    assert.equal(result.body.message, 'Se a conta estiver cadastrada, o código temporário será enviado pelos canais disponíveis.', 'resposta pública deve ser idêntica ao caso de identidade normal - não-enumerável');
    assert.equal(db.state.passwordResets.length, 1, 'exatamente um artifact/código deve ter sido emitido');
    assert.equal(db.state.authArtifacts.length, 1);
    const [sent] = mod.drainMailbox();
    assert.ok(sent && /^\d{6}$/.test(sent.code || ''), 'código real de 6 dígitos deve ter sido enviado');
    assert.equal(db.state.profiles.has(target), false, 'requestReset() NUNCA pode criar profile - só emite o código');
    assert.equal(db.state.accounts.has(target), false, 'requestReset() NUNCA pode criar account - só emite o código');
  }

  // ---------------------------------------------------------------------------
  // 2) código inválido/expirado: zero writes, fail-closed.
  // ---------------------------------------------------------------------------
  {
    const target = 'codigo-invalido@example.com';
    const db = mod.makeDb({ legacyEmails: [target], collations });
    const code = await issueCodeFor(db, target);

    // 2a) código errado.
    const wrong = await callResetPassword(db, target, '000000' === code ? '111111' : '000000', 'SenhaNovaValida1');
    assert.equal(wrong.status, 400);
    assert.equal(db.state.profiles.size, 0, 'código errado não pode criar profile');
    assert.equal(db.state.accounts.size, 0, 'código errado não pode criar account');

    // 2b) código certo, mas expirado - agora a fonte de verdade é o artifact em
    // crewcheck_platform_auth_artifacts, não mais password_resets.
    const artifact = db.state.authArtifacts.find((a) => a.email === target);
    artifact.expires_at = new Date(Date.now() - 60_000);
    const expired = await callResetPassword(db, target, code, 'SenhaNovaValida1');
    assert.equal(expired.status, 400);
    assert.equal(db.state.profiles.size, 0, 'código expirado não pode criar profile');
    assert.equal(db.state.accounts.size, 0, 'código expirado não pode criar account');
    assert.equal(artifact.used_at, null, 'artifact expirado nunca pode ser marcado como consumido');
  }

  // ---------------------------------------------------------------------------
  // 3) código válido: cria exatamente um profile (se ausente) + uma account, com
  // digest atual e must_change_password=0.
  // ---------------------------------------------------------------------------
  {
    const target = 'codigo-valido@example.com';
    const db = mod.makeDb({ legacyEmails: [target], collations });
    const code = await issueCodeFor(db, target);

    const ok = await callResetPassword(db, target, code, 'SenhaRecuperada123');
    assert.equal(ok.status, 200);
    assert.equal(ok.body.message, 'Senha atualizada. Entre novamente.');
    assert.equal(db.state.profiles.size, 1, 'exatamente um profile deve ter sido criado');
    assert.equal(db.state.accounts.size, 1, 'exatamente uma account deve ter sido criada');
    const account = db.state.accounts.get(target);
    assert.equal(account.must_change_password, 0);
    // A senha nova deve validar via passwordDigest() com o formato scrypt atual.
    assert.match(account.password_salt, /^[0-9a-f]{32}$/i);
    assert.match(account.password_hash, /^[0-9a-f]{128}$/i);
    assert.equal(mod.passwordDigest('SenhaRecuperada123', account.password_salt).hash, account.password_hash, 'o hash gravado deve corresponder exatamente à senha enviada, com o salt gravado');
    const artifact = db.state.authArtifacts.find((a) => a.email === target);
    assert.ok(artifact.used_at, 'crewcheck_platform_auth_artifacts.used_at deve ser preenchido no sucesso - essa é agora a fonte canônica de consumo');
  }

  // A code is authority for the issued identity, not any future owner of the email.
  {
    const target = 'generation-replaced@example.com';
    const db = mod.makeDb({ collations,
      seedProfiles: [{ email: target, public_id: 'generation-old', display_name: 'Old' }],
      seedAccounts: [{ email: target, password_hash: 'a'.repeat(128), password_salt: 'b'.repeat(32) }],
    });
    const code = await issueCodeFor(db, target);
    db.state.profiles.set(target, { email: target, public_id: 'generation-new', display_name: 'New' });
    const replacement = { email: target, password_hash: 'c'.repeat(128), password_salt: 'd'.repeat(32), must_change_password: 0 };
    db.state.accounts.set(target, replacement);
    const refused = await callResetPassword(db, target, code, 'NewOwnerPassword123');
    assert.equal(refused.status, 400, 'code issued to previous profile generation must not reset replacement');
    assert.deepEqual(db.state.accounts.get(target), replacement);
  }
  {
    const target = 'legacy-becomes-modern@example.com';
    const db = mod.makeDb({ collations, legacyEmails: [target] });
    const code = await issueCodeFor(db, target);
    db.state.profiles.set(target, { email: target, public_id: 'newly-registered', display_name: 'New' });
    const registered = { email: target, password_hash: 'c'.repeat(128), password_salt: 'd'.repeat(32), must_change_password: 0 };
    db.state.accounts.set(target, registered);
    const refused = await callResetPassword(db, target, code, 'NewOwnerPassword123');
    assert.equal(refused.status, 400, 'legacy-only code cannot reset subsequently registered account');
    assert.deepEqual(db.state.accounts.get(target), registered);
  }

  {
    const target = 'credential-replaced@example.com';
    const profile = { email: target, public_id: 'unchanged-profile' };
    const oldAccount = { email: target, password_hash: 'a'.repeat(128), password_salt: 'b'.repeat(32) };
    const db = mod.makeDb({ collations, seedProfiles: [profile], seedAccounts: [oldAccount] });
    const code = await issueCodeFor(db, target);
    const freshAccount = { email: target, password_hash: 'c'.repeat(128), password_salt: 'd'.repeat(32), must_change_password: 0 };
    db.state.accounts.set(target, freshAccount);
    assert.equal((await callResetPassword(db, target, code, 'ReplacedCredential123')).status, 400);
    assert.deepEqual(db.state.accounts.get(target), freshAccount);
    db.state.authArtifacts[0].created_at = new Date(Date.now() - 2000);
    const freshCode = await issueCodeFor(db, target);
    assert.equal((await callResetPassword(db, target, freshCode, 'FreshRecovery123')).status, 200);
  }
  {
    const target = 'orphan-account@example.com';
    const account = { email: target, password_hash: 'a'.repeat(128), password_salt: 'b'.repeat(32) };
    const db = mod.makeDb({ collations, seedAccounts: [account] });
    const code = await issueCodeFor(db, target);
    assert.equal((await callResetPassword(db, target, code, 'OrphanRecovery123')).status, 200);
    assert.equal(db.state.profiles.size, 1);
  }
  {
    // Existing pre-upgrade reset codes must expire without a scope fallback.
    const target = 'unscoped-code@example.com';
    const db = mod.makeDb({ collations, legacyEmails: [target] });
    const code = await issueCodeFor(db, target);
    const hmac = value => createHmac('sha256', 'test-secret-fixed-for-regression').update(value).digest('hex');
    db.state.authArtifacts[0].code_hash = hmac('auth-artifact-code|password_reset|' + target + '|' + code);
    assert.equal((await callResetPassword(db, target, code, 'OldFormatReset123')).status, 400);
    assert.equal(db.state.accounts.size, 0);
    assert.equal(mod.authArtifactCodeHash('email_verification', target, code), hmac('auth-artifact-code|email_verification|' + target + '|' + code));
    assert.equal(mod.authArtifactHash('email_verification', 'synthetic-token'), hmac('auth-artifact|email_verification|synthetic-token'));
    const scope = mod.resetArtifactIdentityScope(null, null, true);
    assert.equal((await mod.consumeAuthArtifact(db, { purpose: 'password_reset', email: target, token: 'synthetic-token', resetScope: scope, connection: await db.getConnection() })).ok, false);
  }

  // ---------------------------------------------------------------------------
  // 3b) Password-reset standalone is refused, and the HTTP route persists each attempt.
  // ---------------------------------------------------------------------------
  {
    const target = 'attempts-standalone@example.com';
    const db = mod.makeDb({ legacyEmails: [target], collations });
    const code = await issueCodeFor(db, target);
    const wrongCode = code === '000000' ? '111111' : '000000';

    const standalone = await mod.consumeAuthArtifact(db, { purpose: 'password_reset', email: target, code: wrongCode });
    assert.equal(standalone.ok, false);
    assert.equal(db.state.authArtifacts.find((a) => a.email === target).attempts, 0, 'standalone password reset lacks identity authority and must not touch artifacts');
    assert.equal((await mod.consumeAuthArtifact(db, { purpose: 'password_reset', email: target, code })).ok, false);
    assert.equal(db.state.authArtifacts.find((a) => a.email === target).used_at, null);

    const viaResetPassword = await callResetPassword(db, target, wrongCode, 'SenhaQualquerAqui1');
    assert.equal(viaResetPassword.status, 400);
    assert.equal(db.state.authArtifacts.find((a) => a.email === target).attempts, 1);
    for (let i = 0; i < 4; i++) {
      assert.equal((await callResetPassword(db, target, wrongCode, 'SenhaQualquerAqui1')).status, 400);
    }
    assert.equal(db.state.authArtifacts.find((a) => a.email === target).attempts, 5);
    assert.equal((await callResetPassword(db, target, code, 'SenhaValidaMasBloqueada1')).status, 400);
    assert.equal(db.state.profiles.size, 0);
    assert.equal(db.state.accounts.size, 0);
  }

  // ---------------------------------------------------------------------------
  // 3c) falha simulada DEPOIS de um consume bem-sucedido (ex.: o INSERT da account
  // lança) deve fazer rollback de TUDO - inclusive do consumo do artifact - e o
  // mesmo código deve continuar utilizável depois.
  // ---------------------------------------------------------------------------
  {
    const target = 'falha-pos-consume@example.com';
    const db = mod.makeDb({ legacyEmails: [target], collations });
    const code = await issueCodeFor(db, target);

    db.state.failAccountInsertFor = target;
    await assert.rejects(
      () => callResetPassword(db, target, code, 'SenhaQueVaiFalhar1'),
      /SIMULATED_FAILURE_AFTER_CONSUME/,
      'uma falha depois do consume deve propagar (mesmo catch/rethrow de sempre), nunca ser engolida silenciosamente',
    );
    assert.equal(db.state.profiles.size, 0, 'rollback deve desfazer o profile criado antes da falha');
    assert.equal(db.state.accounts.size, 0, 'rollback deve desfazer a tentativa de criar a account');
    const artifact = db.state.authArtifacts.find((a) => a.email === target);
    assert.equal(artifact.used_at, null, 'rollback deve deixar o artifact NÃO consumido - regra 4 do pedido');
    assert.equal(artifact.invalidated_at, null);

    db.state.failAccountInsertFor = null;
    const retry = await callResetPassword(db, target, code, 'SenhaFinalAposRetry1');
    assert.equal(retry.status, 200, 'o mesmo código deve continuar utilizável depois de um rollback - nada foi realmente consumido antes');
    assert.equal(db.state.profiles.size, 1);
    assert.equal(db.state.accounts.size, 1);
    assert.ok(artifact.used_at, 'agora sim, na tentativa que realmente completa, o artifact deve ficar consumido');
  }

  // ---------------------------------------------------------------------------
  // 4) single-use: primeiro consume funciona, segundo consume do MESMO código
  // falha e não cria identidade/account adicional.
  // ---------------------------------------------------------------------------
  {
    const target = 'single-use@example.com';
    const db = mod.makeDb({ legacyEmails: [target], collations });
    const code = await issueCodeFor(db, target);

    const first = await callResetPassword(db, target, code, 'PrimeiraSenhaOk1');
    assert.equal(first.status, 200, 'primeiro consume deve funcionar');
    assert.equal(db.state.profiles.size, 1);
    assert.equal(db.state.accounts.size, 1);
    const hashAfterFirst = db.state.accounts.get(target).password_hash;

    const second = await callResetPassword(db, target, code, 'SegundaSenhaOutra2');
    assert.equal(second.status, 400, 'segundo consume do mesmo código deve falhar (single-use)');
    assert.equal(db.state.profiles.size, 1, 'segundo consume não pode criar profile adicional');
    assert.equal(db.state.accounts.size, 1, 'segundo consume não pode criar account adicional');
    assert.equal(db.state.accounts.get(target).password_hash, hashAfterFirst, 'segundo consume não pode alterar a senha já definida');
  }

  // ---------------------------------------------------------------------------
  // 5) concorrência real: duas resetPassword() concorrentes para o MESMO código
  // (via mutex por e-mail simulando FOR UPDATE) deixam no máximo um profile/
  // account final - nenhuma duplicidade de identidade.
  // ---------------------------------------------------------------------------
  {
    const target = 'concorrencia@example.com';
    const db = mod.makeDb({ legacyEmails: [target], collations });
    const code = await issueCodeFor(db, target);

    const [resultA, resultB] = await Promise.all([
      callResetPassword(db, target, code, 'SenhaConcorrenteA1'),
      callResetPassword(db, target, code, 'SenhaConcorrenteB1'),
    ]);

    const statuses = [resultA.status, resultB.status].sort();
    assert.deepEqual(statuses, [200, 400], 'exatamente uma das duas tentativas concorrentes deve vencer (200) e a outra deve falhar (400) - nunca as duas com sucesso');
    assert.equal(db.state.profiles.size, 1, 'no máximo um profile final, mesmo sob concorrência real');
    assert.equal(db.state.accounts.size, 1, 'no máximo uma account final, mesmo sob concorrência real');
    const winnerPassword = resultA.status === 200 ? 'SenhaConcorrenteA1' : 'SenhaConcorrenteB1';
    const account = db.state.accounts.get(target);
    assert.equal(
      mod.passwordDigest(winnerPassword, account.password_salt).hash,
      account.password_hash,
      'a senha final gravada deve corresponder exatamente à tentativa vencedora, sem mistura entre as duas',
    );
  }

  // ---------------------------------------------------------------------------
  // 6) login depois da recuperação: primeiro e segundo login funcionam, sem pedir
  // nova troca (mustChangePassword:false em ambos) - a ausência de qualquer erro
  // aqui é o que evita o front-end cair em modo Demo/convidado.
  // ---------------------------------------------------------------------------
  {
    const target = 'login-pos-recuperacao@example.com';
    const db = mod.makeDb({ legacyEmails: [target], collations });
    const code = await issueCodeFor(db, target);
    const reset = await callResetPassword(db, target, code, 'MinhaSenhaFinal1');
    assert.equal(reset.status, 200);

    const firstLogin = await callLogin(db, target, 'MinhaSenhaFinal1');
    assert.equal(firstLogin.status, 200, 'primeiro login após recuperação deve funcionar');
    assert.equal(firstLogin.body.ok, true);
    assert.equal(firstLogin.body.message, 'Login realizado.', 'não pode pedir nova troca de senha após a recuperação');
    assert.equal(firstLogin.body.user.mustChangePassword, false);
    assert.equal(firstLogin.body.user.email, target);

    const secondLogin = await callLogin(db, target, 'MinhaSenhaFinal1');
    assert.equal(secondLogin.status, 200, 'segundo login consecutivo também deve funcionar');
    assert.equal(secondLogin.body.message, 'Login realizado.');
    assert.equal(secondLogin.body.user.mustChangePassword, false);
  }

  // ---------------------------------------------------------------------------
  // 7) compatibilidade: identidade atual / profile-only / ambíguo / desconhecido.
  // ---------------------------------------------------------------------------
  {
    // 7a) Identidade atual já existente (não-legado) continua funcionando (upsert de
    // senha via ON DUPLICATE KEY, sem passar pela ponte legada).
    const target = 'identidade-atual@example.com';
    const db = mod.makeDb({
      legacyEmails: [],
      collations,
      seedProfiles: [{ email: target, public_id: 'pub_existente', display_name: 'Existente' }],
      seedAccounts: [{ email: target, password_hash: 'x'.repeat(128), password_salt: 'y'.repeat(32), must_change_password: 0 }],
    });
    const code = await issueCodeFor(db, target);
    const result = await callResetPassword(db, target, code, 'NovaSenhaAtual123');
    assert.equal(result.status, 200);
    assert.equal(db.state.profiles.size, 1, 'não pode duplicar o profile já existente');
    assert.equal(db.state.accounts.size, 1);
    const login = await callLogin(db, target, 'NovaSenhaAtual123');
    assert.equal(login.status, 200);
  }
  {
    // 7b) Profile-only recovery (v14.3.96) continua funcionando: profile existe,
    // account não - resetPassword cria só a account, sem duplicar profile.
    const target = 'profile-only@example.com';
    const db = mod.makeDb({
      legacyEmails: [],
      collations,
      seedProfiles: [{ email: target, public_id: 'pub_profile_only', display_name: 'ProfileOnly' }],
      seedAccounts: [],
    });
    const code = await issueCodeFor(db, target);
    const result = await callResetPassword(db, target, code, 'NovaSenhaProfileOnly1');
    assert.equal(result.status, 200);
    assert.equal(db.state.profiles.size, 1);
    assert.equal(db.state.profiles.get(target).public_id, 'pub_profile_only', 'o profile pré-existente não pode ser substituído/recriado');
    assert.equal(db.state.accounts.size, 1);
  }
  {
    // 7c) Legado ambíguo (>1 linha normalizando para o mesmo e-mail) continua
    // fail-closed - nada é emitido.
    const target = 'ambiguo@example.com';
    const db = mod.makeDb({ legacyEmails: [target, ' Ambiguo@Example.com '], collations });
    const result = await callRequestReset(db, target);
    assert.equal(result.status, 200);
    assert.equal(db.state.passwordResets.length, 0, 'legado ambíguo não pode emitir código - precisa de revisão humana antes');
    assert.equal(mod.drainMailbox().length, 0);
  }
  {
    // 7d) E-mail totalmente desconhecido (sem legado, sem identidade atual)
    // continua sem criar nada.
    const target = 'desconhecido@example.com';
    const db = mod.makeDb({ legacyEmails: [], collations });
    const result = await callRequestReset(db, target);
    assert.equal(result.status, 200);
    assert.equal(db.state.passwordResets.length, 0);
    const fakeAttempt = await callResetPassword(db, target, '123456', 'QualquerSenha123');
    assert.equal(fakeAttempt.status, 400);
    assert.equal(db.state.profiles.size, 0);
    assert.equal(db.state.accounts.size, 0);
  }

  // ---------------------------------------------------------------------------
  // 8) ownership: nenhuma chamada real, em nenhum cenário acima, tocou tabela de
  // roster - checagem sobre o LOG REAL de SQL executado (mais forte que a checagem
  // estática, porque cobre exatamente o que rodou de verdade). Roster recovery não
  // é executado neste teste.
  // ---------------------------------------------------------------------------
  {
    const target = 'ownership-check@example.com';
    const db = trackDb(mod.makeDb({ legacyEmails: [target], collations }));
    const code = await issueCodeFor(db, target);
    await callResetPassword(db, target, code, 'SenhaOwnership123');
    await callLogin(db, target, 'SenhaOwnership123');
    for (const call of db.state.calls) {
      assert.doesNotMatch(call.sql, /crewcheck_rosters|crewcheck_platform_rosters/i, 'nenhuma query real pode tocar tabelas de roster');
    }
  }

  console.log('[p0-legacy-identity-bridge] OK — harness dinâmico prova: emissão sem criação prematura; código inválido/expirado sem writes; código emitido por requestReset() é aceito por resetPassword() via consumeAuthArtifact() (não mais resetHash()/password_resets); auth_artifacts.used_at preenchido no sucesso; reset standalone negado; código errado incrementa attempts via resetPassword, bloqueando após cinco; generation replacement e cadastro após legado negados; falha simulada depois do consume reverte tudo e deixa o código utilizável de novo; single-use; concorrência real via mutex por e-mail deixa no máximo 1 identidade final; dois logins consecutivos pós-recuperação funcionam sem repedir troca; identidade atual/profile-only/ambíguo/desconhecido continuam corretos; nenhuma query tocou tabelas de roster.');
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
