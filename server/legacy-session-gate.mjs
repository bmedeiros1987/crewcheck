import { dbPool, currentSessionProfile, hasMainSessionClaims, requestToken, sendJson, verifyJwt } from './v139/common.mjs';

// These legacy dispatch paths consume a main JWT without the shared v139
// identity gate. Keep public downloads, OAuth callback/health, webhooks and
// static shell out of this gate; the explicit runtime service token has its
// own authorization handler.
const sessionPaths = new Set([
  '/api/radar-flight', '/api/radar-health',
  '/api/maps/provider/status', '/api/maps/route-preview',
  '/api/platform/admin/diagnostics/asaas-webhooks', '/api/platform/admin/diagnostics/asaas',
  '/api/platform/admin/diagnostics/cirium', '/api/platform/admin/diagnostics/cirium/flight',
  '/api/telegram/roster-sync', '/api/telegram/roster',
  '/api/telegram/concierge/ask', '/api/telegram/link/start',
  '/api/telegram/link/status', '/api/telegram/callmebot/authorize',
  '/api/telegram/callmebot/verify', '/api/telegram/send',
  '/api/alarm/health', '/api/alarm/preview', '/api/alarm/test',
  '/api/google-calendar/oauth/start', '/api/google-calendar/oauth/status',
  '/api/google-calendar/oauth/proxy', '/api/google-calendar/oauth/disconnect',
  '/api/admin/partner-accounts', '/api/admin/partner-accounts/resend',
  '/api/partner/demo-profile',
]);
const runtimePaths = new Set(['/api/admin/runtime-patch', '/api/admin/runtime-patch/clear']);

export async function guardLegacySession(req, res, url) {
  const pathname = url.pathname;
  const runtime = runtimePaths.has(pathname);
  if (runtime && [process.env.CREWCHECK_ADMIN_UPDATE_TOKEN, process.env.CREWCHECK_UPDATE_TOKEN].some(value => String(value || '').trim())) return true;
  if (!sessionPaths.has(pathname) && !runtime &&
      !(req.method === 'POST' && (pathname === '/api/email/share' || pathname === '/api/downloads'))) return true;
  // A truly unauthenticated call retains its existing public/offline/service
  // behavior. A presented session must never silently become such a call.
  const presented = /^Bearer\s/i.test(String(req.headers.authorization || '')) ||
    /(?:^|;\s*)crewcheck_auth_token=/.test(String(req.headers.cookie || ''));
  if (!presented) return true;
  try {
    const payload = verifyJwt(requestToken(req));
    if (hasMainSessionClaims(payload)) {
      const db = await dbPool();
      if (!db) throw Object.assign(new Error('database unavailable'), {status:503});
      if (await currentSessionProfile(db, payload)) return true;
    }
    sendJson(res,401,{ok:false,code:'AUTH_REQUIRED',message:'Faça login para continuar.'});
  } catch {
    sendJson(res,503,{ok:false,code:'DATABASE_OFFLINE',message:'Sessão temporariamente indisponível. Tente novamente.'});
  }
  return false;
}
