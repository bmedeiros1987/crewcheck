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

function persistSession(session: AuthSession) {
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
  try {
    localStorage.setItem(TOKEN_KEY, session.token);
    localStorage.setItem(USER_KEY, JSON.stringify(session.user));
  } catch (error) {
    // Half a write would pair this credential with the previous account's identity.
    expireSession();
    throw error;
  }
  window.dispatchEvent(new CustomEvent('crewcheck:auth-changed'));
}

/**
 * Expira apenas a credencial de acesso. Mantém a identidade anterior e os dados
 * locais para que um novo login da mesma pessoa possa retomar a escala. Se outra
 * conta entrar, persistSession detecta a troca e limpa os dados operacionais.
 */
export function expireSession() {
  try { window.dispatchEvent(new Event('crewcheck:auth-will-change')); } catch {}
  localStorage.removeItem(TOKEN_KEY);
  try { window.dispatchEvent(new CustomEvent('crewcheck:auth-expired')); } catch {}
}

export function clearSession() {
  window.dispatchEvent(new Event('crewcheck:auth-will-change'));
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

// A read that never answers must end in "try again", not in a screen loading forever. Long enough
// for a cold server. Writes keep waiting: giving up on one would not say whether it was saved.
const READ_TIMEOUT_MS = 60_000;

async function jsonFetch<T>(url: string, init?: RequestInit, session?: { isCurrent(): boolean; isSameSession(): boolean; onExpired?(): void }): Promise<T> {
  const protectedRequest = !isPublicAuthRequest(url);
  const requestSession = protectedRequest ? captureAuthSession() : null;
  const token = requestSession?.token ?? null;
  const unavailable = () => new AuthClientError(publicApiErrorMessage(null, 0, 'backend_unavailable'), 0, 'BACKEND_UNAVAILABLE', null, 'backend_unavailable');
  const limited = typeof AbortController !== 'undefined' && !init?.signal && (init?.method || 'GET').toUpperCase() === 'GET';
  const controller = limited ? new AbortController() : null;
  const readTimer = controller ? setTimeout(() => controller.abort(), READ_TIMEOUT_MS) : undefined;
  let response: Response;
  let payload: any;
  try {
    response = await fetch(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {}),
      credentials: init?.credentials || 'same-origin',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(init?.headers || {}),
      },
    });
    // A connection that dies halfway through a successful answer is not an empty success.
    payload = await response.json().catch((error: unknown) => {
      if (response.ok && ['AbortError', 'TypeError'].includes((error as Error)?.name)) throw error;
      return {};
    });
  } catch {
    // fetch() itself rejected: offline, DNS/connection failure, or an aborted (timed out)
    // request. There is no response and no session information either way - this must
    // never be confused with a confirmed-invalid session.
    throw unavailable();
  } finally {
    clearTimeout(readTimer);
  }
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

// Credential-issuing responses (login/register/verify-email) are admitted only for the
// newest attempt and only if no auth change (logout, expiry, other tab, newer login)
// happened while the request was in flight. Read fences above stay unchanged.
let sessionAttempt = 0;
function beginSessionAttempt(): () => boolean {
  const attempt = ++sessionAttempt, generation = authGeneration;
  return () => attempt === sessionAttempt && generation === authGeneration;
}
function staleSessionAttempt(): AuthClientError {
  return new AuthClientError('O acesso mudou enquanto a resposta chegava. Tente entrar novamente.', 0, 'STALE_SESSION', null, 'other');
}

export async function getAuthConfig(): Promise<{ ok: boolean; emailVerificationRequired: boolean; captchaRequired: boolean; turnstileSiteKey?: string | null; captchaProvider?: string | null }> {
  return jsonFetch('/api/auth/config');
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
}): Promise<AuthSession | { ok: boolean; verificationRequired: true; emailSent?: boolean; message?: string }> {
  const admit = beginSessionAttempt();
  const response = await jsonFetch<(AuthSession & { ok: boolean }) | { ok: boolean; verificationRequired: true; emailSent?: boolean; message?: string }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if ('token' in response && response.token) {
    if (!admit()) throw staleSessionAttempt();
    persistSession(response);
  }
  return response;
}

export async function verifyEmail(email: string, code: string): Promise<AuthSession> {
  const admit = beginSessionAttempt();
  const session = await jsonFetch<AuthSession & { ok: boolean }>('/api/auth/verify-email', {
    method: 'POST',
    body: JSON.stringify({ email, code }),
  });
  if (!admit()) throw staleSessionAttempt();
  persistSession(session);
  return session;
}

export async function resendVerification(email: string): Promise<{ ok: boolean; sent?: boolean; emailSent?: boolean; message?: string }> {
  return jsonFetch('/api/auth/resend-verification', { method: 'POST', body: JSON.stringify({ email }) });
}

export async function login(email: string, password: string): Promise<AuthSession> {
  // Um token vencido jamais deve acompanhar a tentativa de novo login.
  expireSession();
  const admit = beginSessionAttempt();
  const session = await jsonFetch<AuthSession & { ok: boolean }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  if (!admit()) throw staleSessionAttempt();
  persistSession(session);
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
    localStorage.setItem(USER_KEY, JSON.stringify(payload.user));
    const verifiedOwner = String(payload.user?.id || payload.user?.email || '').trim().toLowerCase();
    if (verifiedOwner !== session.owner) {
      // An authoritative identity upgrade (for example email -> stable ID)
      // starts a fresh consumer generation instead of releasing the old one.
      window.dispatchEvent(new CustomEvent('crewcheck:auth-changed'));
    }
    const verifiedPrimitive = typeof payload.user?.id==='string' && payload.user.id.trim()
      ? payload.user.id.trim().toLowerCase() : typeof payload.user?.email==='string' ? payload.user.email.trim().toLowerCase() : '';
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

/**
 * confirmed: the server names the stored owner for the credential being sent; its local data may go.
 * identified: the server names the account and nothing here contradicts it, but no local owner is proven
 *   (cookie-only session, or an identity stored without an id): the account may go, local data stays.
 * Both carry the account's e-mail, which the request repeats (expectedAccountHeader) for the server to compare.
 * Every other answer stops the deletion: it cannot be undone.
 */
export type DeletionOwner =
  | { status: 'confirmed'; owner: string; email: string }
  | { status: 'identified'; email: string }
  | { status: 'mismatch' } | { status: 'changed' } | { status: 'expired' } | { status: 'unavailable' };

/**
 * Who the server says the captured session belongs to, asked right before an
 * account deletion. Token and identity are two separate stored values, so the
 * stored identity alone never proves whose account would be deleted.
 * Read only: it changes no stored identity and mints no capability.
 */
export async function confirmDeletionOwner(session: ReturnType<typeof captureAuthSession>): Promise<DeletionOwner> {
  // Unreadable storage is a changed session, never a proof.
  const current = () => { try { return session.isCurrent(); } catch { return false; } };
  if (!current()) return { status: 'changed' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GET_ME_TIMEOUT_MS);
  try {
    const payload = await jsonFetch<{ ok: boolean; authenticated?: boolean; user?: Partial<AuthUser> }>('/api/auth/me', { cache: 'no-store', signal: controller.signal });
    if (!current()) return { status: 'changed' };
    const user = payload?.ok === true && payload.authenticated === true ? payload.user : null;
    const id = typeof user?.id === 'string' ? user.id.trim() : '', email = typeof user?.email === 'string' ? user.email.trim() : '';
    if (!user || !email) return { status: 'unavailable' };
    const stored = getStoredUser();
    if (stored?.id && id) {
      if (stored.id !== user.id) return { status: 'mismatch' };
      return session.token?.trim() ? { status: 'confirmed', owner: stored.id, email } : { status: 'identified', email };
    }
    // Without two ids to compare, the e-mail shown to the person must be the server's.
    if (stored?.id || stored?.email) return String(stored.email || '').trim().toLowerCase() === email.toLowerCase() ? { status: 'identified', email } : { status: 'mismatch' };
    // No stored identity at all: with a bearer nothing says whose it is; a cookie-only visit shows no account to contradict.
    return session.token?.trim() ? { status: 'unavailable' } : { status: 'identified', email };
  } catch (error) {
    if ((error as AuthClientError)?.status === 401) { try { if (!getToken()) return { status: 'expired' }; } catch {} }
    return { status: current() ? 'unavailable' : 'changed' };
  } finally {
    clearTimeout(timer);
  }
}

/** The shared cookie can change after the question above. The server refuses unless its session is this account. */
export const expectedAccountHeader = (email: string) => ({ 'x-crewcheck-expected-account': encodeURIComponent(email) });

export const DELETION_MISMATCH_TEXT = 'O login deste dispositivo não corresponde à conta exibida. Nada foi excluído. Saia, entre novamente e tente outra vez.';
export const DELETION_UNAVAILABLE_TEXT = 'Não foi possível confirmar de quem é este login. Nada foi excluído. Tente de novo em instantes ou entre novamente.';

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
