/** A local delivery capability, not a server-side grant for sending to a recipient. */
import { captureAuthSession, captureConfirmedGetMe, getMe, getStoredUser, isConfirmedGetMeCurrent } from './authClient';
import type { AuthUser } from './authClient';
import type { YearRecap } from './yearRecap';

const denied = () => new Error('Não foi possível confirmar esta sessão e a matrícula da escala. Entre novamente e tente outra vez.');
const stableId = (user: AuthUser | null | undefined): string => typeof user?.id === 'string' ? user.id.trim() : '';
const eligible = (user: AuthUser | null | undefined) => !!stableId(user) && !['guest', 'visitor'].includes(String(user?.role || '').toLowerCase());
export type CrewToken = (source: { crewId?: string | null; crewName?: string | null }) => string;
export type RecapSource = Readonly<{
  session: ReturnType<typeof captureAuthSession>;
  owner: string;
  crew: string;
  crewToken: CrewToken;
}>;
export type RecapDelivery = Readonly<{ isCurrent(): boolean }>;
const sourceRecords = new WeakSet<object>();
const deliveryRecords = new WeakMap<object, YearRecap>();

/** Capture the owner of the snapshot before any historical roster reads begin. */
export function captureRecapSource(crew: string, crewToken: CrewToken): RecapSource | null {
  const user = getStoredUser(), owner = stableId(user), session = captureAuthSession();
  if (!eligible(user) || !session.token || session.owner !== owner.toLowerCase() ||
    !crew.startsWith('ID:') || crewToken({ crewId: user?.crewId }) !== crew) return null;
  const source = Object.freeze({ owner, crew, crewToken, session });
  sourceRecords.add(source);
  return source;
}
export function isRecapSourceCurrent(source: RecapSource | null): boolean {
  if (!source || !sourceRecords.has(source) || !source.session.isCurrent()) return false;
  const user = getStoredUser();
  return eligible(user) && stableId(user) === source.owner && source.crewToken({ crewId: user?.crewId }) === source.crew;
}

/** Server confirms the exact stable ID and crew ID for the captured generation.
 * Email fallback, local identity and arbitrary successful requests confer no authority.
 * The canonical getMe lease is short-lived and revocable.
 */
export async function admitRecapDelivery(source: RecapSource | null, recap: YearRecap, snapshotCurrent: () => boolean): Promise<RecapDelivery> {
  const current = () => snapshotCurrent() && isRecapSourceCurrent(source);
  if (!source || !current()) throw denied();
  const user = await getMe({ isCurrent: current });
  if (!current() || !eligible(user) || stableId(user) !== source.owner ||
    source.crewToken({ crewId: user.crewId }) !== source.crew) throw denied();
  const proof = captureConfirmedGetMe();
  if (!proof || proof.owner !== source.owner.toLowerCase() || !isConfirmedGetMeCurrent(proof)) throw denied();
  const ticket = Object.freeze({ isCurrent: () => current() && isConfirmedGetMeCurrent(proof) });
  deliveryRecords.set(ticket, recap);
  return ticket;
}

export function assertRecapDelivery(ticket: RecapDelivery, recap: YearRecap) {
  if (!ticket || deliveryRecords.get(ticket) !== recap || !ticket.isCurrent()) throw denied();
}
export async function recapDeliveryStep<T>(ticket: RecapDelivery, recap: YearRecap, operation: () => Promise<T>): Promise<T> {
  assertRecapDelivery(ticket, recap);
  const value = await operation();
  assertRecapDelivery(ticket, recap);
  return value;
}

// The generic email endpoint accepts arbitrary addresses, and Telegram resolves
// a mutable link without atomically comparing the expected recipient/session.
// A client read lease cannot authorize either irreversible external transfer.
export const RECAP_REMOTE_DELIVERY_AVAILABLE = false;
export const RECAP_REMOTE_UNAVAILABLE = 'Envio direto temporariamente indisponível. Baixe o PDF ou a arte para compartilhar.';
export function requireRecapRecipient(ticket: RecapDelivery, recap: YearRecap): never {
  assertRecapDelivery(ticket, recap);
  throw new Error(RECAP_REMOTE_UNAVAILABLE);
}
