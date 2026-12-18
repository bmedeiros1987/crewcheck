export interface AuthUser {
  id: string | null;
  name: string;
  email: string;
  emailVerified?: boolean;
  role?: string;
  crewId?: string | null;
  base?: string | null;
  rank?: string | null;
  hasVirtualBase?: boolean;
  virtualBase?: string | null;
  subscriptionPlan?: string;
  subscriptionStatus?: string;
  premiumAccess?: boolean;
  trialEligible?: boolean;
  trialExpiresAt?: string | null;
  premiumExpiresAt?: string | null;
  phoneCountryIso?: string | null;
  phoneCountryCode?: string | null;
  phoneE164?: string | null;
}

export interface AuthSession {
  user: AuthUser;
  token: string;
  expiresAt?: string;
}

const TOKEN_KEY = 'crewcheck_auth_token';
const USER_KEY = 'crewcheck_auth_user';
const PUBLIC_AUTH_ENDPOINTS = new Set([
  '/api/auth/config',
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/verify-email',
  '/api/auth/resend-verification',
  '/api/auth/request-reset',
  '/api/auth/reset-password',
]);

export function getToken(): string | null { return localStorage.getItem(TOKEN_KEY); }

export function getStoredUser(): AuthUser | null {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw) as AuthUser; } catch { return null; }
}

export function isAuthenticated(): boolean { return Boolean(getToken()); }

let authGeneration = 0;
if (typeof window !== 'undefined') {
  for (const name of ['crewcheck:auth-will-change', 'crewcheck:auth-changed', 'crewcheck:auth-expired'])
    window.addEventListener(name, () => { authGeneration += 1; });
  window.addEventListener('storage', (event) => {
    if (event.key === null || event.key === TOKEN_KEY || event.key === USER_KEY) authGeneration += 1;
    // sessionStorage belongs to this tab, even when another tab changes the login.
    if (event.key === null || event.key === TOKEN_KEY) {
      try { sessionStorage.removeItem('crewcheck_demo_active'); } catch {}
    }
  });
}

/** Read fence only: never establishes or changes an account. */
export function captureAuthSession() {
  const token = getToken(), generation = authGeneration;
  const owner = String(getStoredUser()?.id || getStoredUser()?.email || '').trim().toLowerCase();
  return { token, owner, isCurrent: () => generation === authGeneration && token === getToken()
    && owner === String(getStoredUser()?.id || getStoredUser()?.email || '').trim().toLowerCase() };
}


// Local read admission only. A stored identity/token or successful unrelated API
// response cannot mint this capability; only this module's canonical getMe can.
export type ConfirmedGetMe = Readonly<{owner:string;verifiedAt:number}>;
const confirmedGetMeRecords = new WeakMap<object,{session:ReturnType<typeof captureAuthSession>;request:number;deadline:number;start:number}>();
let confirmedGetMe: ConfirmedGetMe | null = null;
let getMeReadGeneration = 0;
export function isConfirmedGetMeCurrent(value: unknown): value is ConfirmedGetMe {
  if (!value || typeof value !== 'object') return false;
  const record=confirmedGetMeRecords.get(value),cap=value as ConfirmedGetMe;
  const age=Date.now()-cap.verifiedAt;
  return Boolean(record && value===confirmedGetMe && record.request===getMeReadGeneration
    && record.session.token && record.session.isCurrent() && cap.owner===record.session.owner
    && age>=0 && age<300_000 && performance.now()>=record.start && performance.now()<record.deadline);
}
export function captureConfirmedGetMe(): ConfirmedGetMe | null {
  return isConfirmedGetMeCurrent(confirmedGetMe) ? confirmedGetMe : null;
}


export function crewcheckAuthHeader(extra: Record<string, string> = {}): Record<string, string> {
  const token = getToken();
  return { ...extra, ...(token ? { authorization: `Bearer ${token}` } : {}) };
}

function endDemo() {
  try { sessionStorage.removeItem('crewcheck_demo_active'); } catch {}
  try {
    localStorage.removeItem('crewcheck_demo_mode_seen');
    localStorage.removeItem('crewcheck_partner_demo_account');
    localStorage.removeItem('crewcheck_partner_name');
  } catch {}
}

export function startAnonymousDemo(): boolean {
  if (getToken()) return false;
  // Expiration retains the last profile for re-login. Don't show it in the demo.
  if (localStorage.getItem(USER_KEY)) clearSession();
  else authGeneration += 1;
  sessionStorage.setItem('crewcheck_demo_active', '1');
  localStorage.setItem('crewcheck_demo_mode_seen', '1');
  return true;
}

function persistSession(session: AuthSession) {
  endDemo();
  try {
    const previousRaw = localStorage.getItem(USER_KEY);
    const previous = previousRaw ? JSON.parse(previousRaw) as AuthUser : null;
    const previousKey = String(previous?.id || previous?.email || '').toLowerCase();
    const nextKey = String(session.user?.id || session.user?.email || '').toLowerCase();
    if (previousKey && nextKey && previousKey !== nextKey) {
      window.dispatchEvent(new Event('crewcheck:auth-will-change'));
      sessionStorage.removeItem('crewcheck_roster');
      sessionStorage.removeItem('crewcheck_compliance');
      sessionStorage.removeItem('crewcheck_gym');
      sessionStorage.removeItem('crewcheck_source_file');
      localStorage.removeItem('crewcheck_roster_sync_latest_v108134');
      localStorage.removeItem('crewcheck_latest_roster_bundle');
    }
  } catch {}
  localStorage.setItem(TOKEN_KEY, session.token);
  localStorage.setItem(USER_KEY, JSON.stringify(session.user));
  window.dispatchEvent(new CustomEvent('crewcheck:auth-changed'));
}

/**
 * Expira apenas a credencial de acesso. Mantém a identidade anterior e os dados
 * locais para que um novo login da mesma pessoa possa retomar a escala. Se outra
 * conta entrar, persistSession detecta a troca e limpa os dados operacionais.
 */
export function expireSession() {
  try { window.dispatchEvent(new Event('crewcheck:auth-will-change')); } catch {}
  endDemo();
  localStorage.removeItem(TOKEN_KEY);
  try { window.dispatchEvent(new CustomEvent('crewcheck:auth-expired')); } catch {}
}

export function clearSession() {
  window.dispatchEvent(new Event('crewcheck:auth-will-change'));
  endDemo();
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  window.dispatchEvent(new CustomEvent('crewcheck:auth-changed'));
  try {
    sessionStorage.removeItem('crewcheck_roster');
    sessionStorage.removeItem('crewcheck_compliance');
    sessionStorage.removeItem('crewcheck_gym');
    sessionStorage.removeItem('crewcheck_source_file');
    localStorage.removeItem('crewcheck_roster_sync_latest_v108134');
    localStorage.removeItem('crewcheck_latest_roster_bundle');
  } catch {}
}

/**
 * session_expired: the backend confirmed the credential/token itself is invalid - the
 *   only reason that should ever clear a stored session.
 * invalid_credentials: a login/register attempt was rejected (wrong password, etc.) -
 *   not a session problem, there was no session yet.
 * rate_limited: too many requests (429). The account and session are still fine.
 * account_state: the account exists and the token may be valid, but something about the
 *   account itself needs attention (403). Recoverable - must not look like a logout.
 * backend_unavailable: network failure, timeout/abort, or a 5xx/0-status response. No
 *   information about the session was obtained either way.
 * other: anything not covered above (400, 404, 402, ...).
 */
export type AuthErrorReason = 'session_expired' | 'invalid_credentials' | 'rate_limited' | 'account_state' | 'backend_unavailable' | 'other';

export class AuthClientError extends Error {
  status?: number;
  code?: string;
  payload?: any;
  reason: AuthErrorReason;
  constructor(message: string, status?: number, code?: string, payload?: any, reason: AuthErrorReason = 'other') {
    super(message);
    this.name = 'AuthClientError';
    this.status = status;
    this.code = code;
    this.payload = payload;
    this.reason = reason;
  }
}

function requestPath(url: string): string {
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://crewcheck.local';
    return new URL(url, base).pathname;
  } catch {
    return String(url || '').split('?')[0];
  }
}

function isPublicAuthRequest(url: string): boolean {
  return PUBLIC_AUTH_ENDPOINTS.has(requestPath(url));
}

// status 0 is the sentinel used below for "no HTTP response was ever received" (network
// failure, DNS, connection refused, or an aborted/timed-out request) - never a real
// server-issued status, so it can't collide with an actual response code.
function classifyAuthErrorReason(status: number, code: string, protectedRequest: boolean): AuthErrorReason {
  if (code === 'DATABASE_REQUIRED' || code === 'DATABASE_MIGRATION_REQUIRED' || code === 'BACKEND_UNAVAILABLE' || status === 0 || status >= 500) {
    return 'backend_unavailable';
  }
  if (status === 401) return (code === 'AUTH_REQUIRED' || protectedRequest) ? 'session_expired' : 'invalid_credentials';
  if (status === 429) return 'rate_limited';
  if (status === 403) return 'account_state';
  return 'other';
}

function publicApiErrorMessage(payload: any, status: number, reason: AuthErrorReason): string {
  if (reason === 'backend_unavailable') {
    return String(payload?.message || 'O CrewCheck não conseguiu se conectar ao servidor agora. Seus dados locais continuam disponíveis; tente novamente em alguns instantes.');
  }
  if (reason === 'rate_limited') return String(payload?.message || 'Muitas tentativas em pouco tempo. Aguarde um instante e tente novamente.');
  if (reason === 'account_state') return String(payload?.message || 'Sua conta precisa de atenção antes de continuar. Confira as instruções enviadas ou contate o suporte.');
  if (reason === 'session_expired') return 'Sua sessão expirou. Entre novamente para continuar.';
  if (reason === 'invalid_credentials') return String(payload?.message || 'E-mail ou senha inválidos. Confira os dados e tente novamente.');
  const code = String(payload?.code || '').toUpperCase();
  if (code === 'PREMIUM_REQUIRED' || status === 402) return String(payload?.message || 'Este recurso requer uma assinatura Premium.');
  return String(payload?.message || (`Erro HTTP ${status}`));
}

async function jsonFetch<T>(url: string, init?: RequestInit, session?: { isCurrent(): boolean; isSameSession(): boolean; onExpired?(): void }): Promise<T> {
  const protectedRequest = !isPublicAuthRequest(url);
  const requestSession = protectedRequest ? captureAuthSession() : null;
  const token = requestSession?.token ?? null;
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      credentials: init?.credentials || 'same-origin',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(init?.headers || {}),
      },
    });
  } catch {
    // fetch() itself rejected: offline, DNS/connection failure, or an aborted (timed out)
    // request. There is no response and no session information either way - this must
    // never be confused with a confirmed-invalid session.
    throw new AuthClientError(publicApiErrorMessage(null, 0, 'backend_unavailable'), 0, 'BACKEND_UNAVAILABLE', null, 'backend_unavailable');
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.ok === false) {
    const reason = classifyAuthErrorReason(response.status, String(payload?.code || '').toUpperCase(), protectedRequest);
    // A guest401 is still rejected, but cannot expire a session that never existed.
    if (reason === 'session_expired' && Boolean(token) && token === getToken() && (!requestSession || requestSession.isCurrent()) && (!session || session.isCurrent())) {
      session?.onExpired?.();
      if (token === getToken() && (!requestSession || requestSession.isCurrent()) && (!session || session.isSameSession())) expireSession();
    }
    throw new AuthClientError(publicApiErrorMessage(payload, response.status, reason), response.status, payload?.code, payload, reason);
  }
  return payload as T;
}

export async function getAuthConfig(): Promise<{ ok: boolean; emailVerificationRequired: boolean; captchaRequired: boolean; turnstileSiteKey?: string | null; captchaProvider?: string | null }> {
  return jsonFetch('/api/auth/config');
}

type VerificationPending = { ok: true; verificationRequired: true; emailSent?: boolean; message?: string };
type SessionResponse = (AuthSession & { ok: boolean }) | VerificationPending;
let sessionAttempt = 0;

function invalidSessionResponse() {
  return new AuthClientError('Não foi possível confirmar o acesso. Tente novamente.', 0, 'INVALID_SESSION_RESPONSE', null, 'backend_unavailable');
}

function beginSessionRequest(email: string) {
  const attempt = ++sessionAttempt;
  const previous = captureAuthSession();
  return (response: SessionResponse) => {
    if (attempt !== sessionAttempt || !previous.isCurrent()) {
      throw new AuthClientError('O acesso mudou durante a solicitação.', 0, 'STALE_SESSION');
    }
    if (response?.ok !== true || !('token' in response) || typeof response.token !== 'string' || !response.token.trim()
      || typeof response.user?.email !== 'string' || !response.user.email.trim()
      || response.user.email.trim().toLowerCase() !== email.trim().toLowerCase()) {
      throw invalidSessionResponse();
    }
    persistSession(response);
  };
}

export async function register(payload: {
  email: string;
  password: string;
  confirmPassword: string;
  firstName?: string;
  lastName?: string;
  name?: string;
  role?: string;
  rank?: string;
  turnstileToken?: string | null;
  hasVirtualBase?: boolean;
  virtualBase?: string;
  usageIntent?: string;
  telegramUsername?: string;
  phoneCountryIso?: string;
  phoneCountryCode?: string;
  phoneLocal?: string;
  phoneE164?: string;
}): Promise<AuthSession | VerificationPending> {
  const commit = beginSessionRequest(payload.email);
  const response = await jsonFetch<SessionResponse>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (response?.ok === true && 'verificationRequired' in response && response.verificationRequired === true) return response;
  commit(response);
  return response;
}

export async function verifyEmail(email: string, code: string): Promise<AuthSession> {
  const commit = beginSessionRequest(email);
  const session = await jsonFetch<AuthSession & { ok: boolean }>('/api/auth/verify-email', {
    method: 'POST',
    body: JSON.stringify({ email, code }),
  });
  commit(session);
  return session;
}

export async function resendVerification(email: string): Promise<{ ok: boolean; sent?: boolean; emailSent?: boolean; message?: string }> {
  return jsonFetch('/api/auth/resend-verification', { method: 'POST', body: JSON.stringify({ email }) });
}

export async function login(email: string, password: string): Promise<AuthSession> {
  // Um token vencido jamais deve acompanhar a tentativa de novo login.
  expireSession();
  const commit = beginSessionRequest(email);
  const session = await jsonFetch<AuthSession & { ok: boolean }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  commit(session);
  return session;
}

export type PasswordResetDelivery = 'email' | 'telegram' | 'both' | 'telegram-call';

export async function requestPasswordReset(
  email: string,
  delivery: PasswordResetDelivery = 'both',
): Promise<{ ok: boolean; emailSent?: boolean; emailStatus?: unknown; delivery?: PasswordResetDelivery; message?: string }> {
  return jsonFetch('/api/auth/request-reset', {
    method: 'POST',
    body: JSON.stringify({ email, delivery }),
  });
}

export async function confirmPasswordReset(payload: { email: string; code: string; password: string; confirmPassword: string }): Promise<{ ok: boolean; message?: string }> {
  return jsonFetch('/api/auth/reset-password', { method: 'POST', body: JSON.stringify(payload) });
}

const GET_ME_TIMEOUT_MS = 10_000;

export async function getMe(options: { isCurrent?(): boolean; onSessionExpired?(): void } = {}): Promise<AuthUser> {
  const session = captureAuthSession();
  const readStart=typeof performance!=='undefined'?performance.now():NaN;
  const readGeneration=++getMeReadGeneration;
  confirmedGetMe=null;
  const isCurrent = () => Boolean(session.token) && session.isCurrent() && (options.isCurrent?.() ?? true);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GET_ME_TIMEOUT_MS);
  try {
    // An aborted fetch rejects inside jsonFetch's own try/catch and is classified as
    // backend_unavailable there, the same as any other network failure - a slow backend
    // must fail fast into "try again", not hang the app shell indefinitely.
    const payload = await jsonFetch<{ ok: boolean; authenticated?: boolean; stayAlarmLease?:{serverNow:number;sessionExpiresAt:number}; user: AuthUser }>('/api/auth/me', { signal: controller.signal }, { isCurrent, isSameSession: session.isCurrent, onExpired: options.onSessionExpired });
    if (!isCurrent()) throw new AuthClientError('Session changed.', 0, 'STALE_SESSION', null, 'other');
    if (payload?.ok !== true || payload.authenticated === false) throw invalidSessionResponse();
    const verifiedPrimitive = typeof payload.user?.id==='string' && payload.user.id.trim()
      ? payload.user.id.trim().toLowerCase() : typeof payload.user?.email==='string' ? payload.user.email.trim().toLowerCase() : '';
    if (!verifiedPrimitive) throw invalidSessionResponse();
    localStorage.setItem(USER_KEY, JSON.stringify(payload.user));
    const verifiedOwner = String(payload.user?.id || payload.user?.email || '').trim().toLowerCase();
    if (verifiedOwner !== session.owner) {
      // An authoritative identity upgrade (for example email -> stable ID)
      // starts a fresh consumer generation instead of releasing the old one.
      window.dispatchEvent(new CustomEvent('crewcheck:auth-changed'));
    }
    const lease=payload.stayAlarmLease;
    const horizon=lease&&Number.isSafeInteger(lease.serverNow)&&Number.isSafeInteger(lease.sessionExpiresAt)?Math.min(300_000,lease.sessionExpiresAt-lease.serverNow):NaN;
    if(Number.isFinite(readStart)&&Number.isFinite(horizon)&&horizon>0&&performance.now()<readStart+horizon && payload.ok===true && payload.authenticated===true && payload.user && !Array.isArray(payload.user) && verifiedPrimitive
      && verifiedPrimitive===session.owner && isCurrent() && readGeneration===getMeReadGeneration
      && !['visitor','guest'].includes(payload.user.role||'')) {
      const cap=Object.freeze({owner:verifiedPrimitive,verifiedAt:Date.now()});
      confirmedGetMeRecords.set(cap,{session,request:readGeneration,deadline:readStart+horizon,start:readStart});confirmedGetMe=cap;
    }
    return payload.user;
  } finally {
    clearTimeout(timer);
  }
}

export async function logout(): Promise<void> {
  // Local logout is the security boundary: do not keep an authenticated client
  // alive while waiting for a slow/offline network request.
  clearSession();
  void jsonFetch('/api/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});
}

export async function authFetch<T>(url: string, init?: RequestInit): Promise<T> {
  return jsonFetch<T>(url, init);
}
// delivery: 'email' | 'telegram' | 'both' | 'telegram-call'
