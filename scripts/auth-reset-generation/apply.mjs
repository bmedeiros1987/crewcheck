import fs from 'node:fs';

const path = 'server/v139/auth.mjs';
let source = fs.readFileSync(path, 'utf8');
if (!source.includes('function resetArtifactIdentityScope(')) {
  function replace(anchor, replacement, count = 1) {
    if (source.split(anchor).length - 1 !== count) throw new Error('auth-reset-generation: unexpected anchor: ' + anchor.slice(0, 120));
    source = source.split(anchor).join(replacement);
  }
  replace('function authArtifactCodeHash(purpose, email, code) {', `// A reset is an authority for the identity under the caller's profile/account
// locks, not for any later account with the same email. Legacy-only recovery
// has no modern generation yet; its scope cannot match a materialized account.
function resetArtifactIdentityScope(profile, account, legacyEligible) {
  if (profile && !String(profile.public_id || '').trim()) return null;
  if (!profile && !account && !legacyEligible) return null;
  if (!profile && account && !account.password_hash && !account.password_salt) return null;
  const identity = profile || account
    ? ['modern', profile?.public_id ?? null, account ? [account.password_hash ?? null, account.password_salt ?? null] : null]
    : ['legacy-only'];
  return crypto.createHmac('sha256', authSecret()).update(JSON.stringify(['password-reset-identity-v1', identity])).digest('hex');
}

function authArtifactCodeHash(purpose, email, code, resetScope = null) {
  if (purpose === 'password_reset') {
    if (!resetScope) throw new Error('AUTH_RESET_SCOPE_REQUIRED');
    return crypto.createHmac('sha256', authSecret()).update(JSON.stringify(['auth-artifact-reset-v1', safeEmail(email), resetScope, String(code)])).digest('hex');
  }`);
  replace('requestedIpHash = null, connection: providedConnection = null }) {', 'requestedIpHash = null, resetScope = null, connection: providedConnection = null }) {');
  replace("  const ttl = Math.max(5, Math.min(30, Number(ttlMinutes) || 15));", "  if (purpose === 'password_reset' && (!providedConnection || !resetScope || !includeFallbackCode)) throw new Error('AUTH_RESET_SCOPE_REQUIRED');\n  const ttl = Math.max(5, Math.min(30, Number(ttlMinutes) || 15));");
  replace('authArtifactCodeHash(purpose, normalizedEmail, code)', 'authArtifactCodeHash(purpose, normalizedEmail, code, resetScope)', 2);
  replace("code = '', connection: providedConnection = null }) {", "code = '', resetScope = null, connection: providedConnection = null }) {");
  replace("  const tokenHash = token ? authArtifactHash(purpose, token) : '';", "  // No password-reset token or standalone consumer: the verified identity locks are required.\n  if (purpose === 'password_reset' && (!providedConnection || !resetScope || token)) return { ok: false, reason: 'invalid' };\n  const tokenHash = token ? authArtifactHash(purpose, token) : '';");
  replace("SELECT email FROM crewcheck_platform_profiles WHERE email=? LIMIT 1 FOR UPDATE", "SELECT email,public_id FROM crewcheck_platform_profiles WHERE email=? LIMIT 1 FOR UPDATE", 2);
  replace("SELECT email FROM crewcheck_platform_accounts WHERE email=? LIMIT 1 FOR UPDATE", "SELECT email,password_hash,password_salt FROM crewcheck_platform_accounts WHERE email=? LIMIT 1 FOR UPDATE", 2);
  replace("    resetArtifact = await issueAuthArtifact(db, {", `    const resetScope = resetArtifactIdentityScope(lockedProfiles[0], lockedAccounts[0], lockedLegacyEligible);
    if (!resetScope) {
      await connection.rollback();
      return sendJson(res, 200, generic);
    }
    resetArtifact = await issueAuthArtifact(db, {`);
  replace("      includeFallbackCode: true,\n      connection,", "      includeFallbackCode: true,\n      resetScope,\n      connection,");
  replace("    const consumed = await consumeAuthArtifact(db, { purpose: 'password_reset', email, code, connection });", `    const resetScope = resetArtifactIdentityScope(lockedProfiles[0], lockedAccounts[0], legacyBridgeEligible);
    if (!resetScope) {
      await connection.rollback();
      return sendJson(res, 400, { ok: false, message: 'Código inválido ou expirado. Solicite outro.' });
    }
    const consumed = await consumeAuthArtifact(db, { purpose: 'password_reset', email, code, resetScope, connection });`);
  // Once rollback fails the driver connection may still have an open transaction.
  // Only the owner of a pooled connection can discard it; a shared helper
  // propagates the error so its caller can roll back/discard the whole unit.
  replace('  const connection = providedConnection || await db.getConnection();\n  try {', '  const connection = providedConnection || await db.getConnection();\n  let discard = false;\n  try {', 2);
  replace('    if (ownsConnection) { try { await connection.rollback(); } catch {} }\n    throw error;\n  } finally {\n    if (ownsConnection) connection.release();', '    if (ownsConnection) {\n      try { await connection.rollback(); }\n      catch { discard = true; connection.destroy(); }\n    }\n    throw error;\n  } finally {\n    if (ownsConnection && !discard) connection.release();', 2);
  for (const [name, next] of [['requestReset', 'resetPassword'], ['resetPassword', 'me']]) {
    const start = source.indexOf('async function ' + name + '(');
    const end = source.indexOf('async function ' + next + '(', start + 1);
    if (start < 0 || end < 0) throw new Error('auth-reset-generation: missing reset route');
    let route = source.slice(start, end);
    const acquire = '  const connection = await db.getConnection();';
    const cleanup = '    try { await connection.rollback(); } catch {}\n    throw error;\n  } finally {\n    connection.release();';
    if (route.split(acquire).length !== 2 || route.split(cleanup).length !== 2) throw new Error('auth-reset-generation: unexpected reset cleanup');
    route = route.replace(acquire, acquire + '\n  let discard = false;');
    route = route.replace(cleanup, '    try { await connection.rollback(); }\n    catch { discard = true; connection.destroy(); }\n    throw error;\n  } finally {\n    if (!discard) connection.release();');
    source = source.slice(0, start) + route + source.slice(end);
  }
  fs.writeFileSync(path, source);
}
console.log('[crewcheck:prepare] password-reset identity scope applied.');
