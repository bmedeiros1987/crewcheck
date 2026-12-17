import { createHash, randomUUID } from 'node:crypto';
import { NATIVE_PACKAGE, NATIVE_PROJECT, validNativeDeliveryId, withNativeDeliveryState } from './registry.mjs';
import { findPublishedGateOccurrence, radarFlightId } from '../../shared/gate-query-day.mjs';
import { nativeGateEvent, isNativeGateEvent, validNativeGateSource, verifyNativeGateEvent } from './gate-source.mjs';

export const NATIVE_DELIVERY_QUEUE_ENABLED = false;
const BINDING_FIELDS = ['revision', 'consentRevision', 'generation', 'tokenRevision'];
const TERMINAL_RESULTS = new Set(['accepted_unconfirmed', 'rejected', 'expired']);
const JOB_STATES = new Set(['queued', 'dispatching', 'cancelled', 'uncertain', ...TERMINAL_RESULTS]);
const queueError = (code, status) => Object.assign(new Error(code), {code, status});
const gateNotConfirmed = new Error('NATIVE_GATE_SOURCE_NOT_CONFIRMED');

function scoped(raw) {
  return {
    identity: {ownerId: raw?.identity?.ownerId, email: raw?.identity?.email},
    installationId: raw?.installationId,
    eventKey: raw?.eventKey,
  };
}

function checkJob(job) {
  if (job === null) return;
  if (job.schema !== 1 || !validNativeDeliveryId(job.id) || !JOB_STATES.has(job.state)
    || !Number.isSafeInteger(job.scheduledAt) || !Number.isSafeInteger(job.expiresAt) || job.scheduledAt >= job.expiresAt
    || BINDING_FIELDS.some(field => !Number.isSafeInteger(job[field]) || job[field] < 1)
    || (job.gateSource !== undefined && (!validNativeGateSource(job.gateSource?.gateSourceKey)
      || !Number.isSafeInteger(job.gateSource.observedAt) || job.gateSource.observedAt <= 0
      || (job.gateSource.audience !== undefined && (typeof job.gateSource.audience !== 'string'
        || !/^[a-f0-9]{64}$/.test(job.gateSource.audience)))
      || typeof job.gateSource.revision !== 'string' || !/^[a-f0-9]{64}$/.test(job.gateSource.revision)))
    || (job.claimId !== null && !validNativeDeliveryId(job.claimId))
    || (job.state === 'queued' && job.claimId !== null)
    || (job.state === 'dispatching' && job.claimId === null)) throw queueError('NATIVE_INVALID_DELIVERY_STATE',503);
}

function bindingMatches(binding, job) {
  return binding?.active === true && BINDING_FIELDS.every(field => binding[field] === job[field]);
}

/** Unmounted worker. The caller supplies a trusted owner/installation and a
 * stable source-event key. Gate jobs also have an opaque occurrence/revision
 * proof. Profile deletion erases its namespace.
 *
 * lockGateSource is an optional trusted host reader, never a request callback.
 * The readSourceState capability locks an existing state row in this SQL
 * transaction. The order is profile, binding/token, outbox, source. A source
 * writer must commit before calling the queue, or use this same order.
 * No provider reads belong in the reader.
 */
export function createNativeDeliveryQueue({enabled = NATIVE_DELIVERY_QUEUE_ENABLED, db, protection, clock = Date.now, lockGateSource,
  gateTargetsEnabled = false, listGateSources, lockAuthorizedRoster } = {}) {
  const now = () => {
    const value = clock();
    if (!Number.isSafeInteger(value)) throw queueError('NATIVE_CLOCK_REQUIRED',503);
    return value;
  };
  async function gateDecision(readSourceState, scope, expected, lockSession, binding) {
    const unavailable = { status: 'unavailable' };
    if (typeof lockGateSource !== 'function') return unavailable;
    const identity = Object.freeze({ ...scope.identity });
    const read = await lockGateSource(readSourceState, Object.freeze({identity,gateSourceKey:expected.gateSourceKey}));
    const key = {...expected,eventKey:scope.eventKey};
    const proof = verifyNativeGateEvent(read, identity.ownerId, key, now());
    if (proof.status !== 'confirmed') return proof;
    // A target-aware job must never fall back to the legacy dispatch path.
    if (gateTargetsEnabled !== true) return expected.audience ? unavailable : proof;
    if (typeof lockAuthorizedRoster !== 'function') return unavailable;
    // Same connection and order on admission, both dispatch checks and open.
    // This host reader attests the session linked to the active installation
    // and the canonical roster independently of the gate cache or request.
    const current = await lockAuthorizedRoster(readSourceState,
      Object.freeze({identity,installationId:scope.installationId}));
    if (current?.active !== true || current.ownerId !== identity.ownerId
      || current.installationId !== scope.installationId || !bindingMatches(current.binding,binding)
      || current.revision !== read.source.rosterRevision || !Array.isArray(current.events)
      || typeof current.sessionId !== 'string' || !/^watch1_[a-f0-9]{64}$/.test(current.sessionId)) return unavailable;
    const authority = await lockSession(current.sessionId, now);
    const time = now();
    if (!authority?.authenticated || authority.revoked !== false || authority.expiresAt < expected.expiresAt
      || current.authorityEpoch !== authority.epoch || time >= expected.expiresAt) return unavailable;
    const fresh = verifyNativeGateEvent(read, identity.ownerId, key, time);
    if (fresh.status !== 'confirmed') return fresh;
    const {flight,origin,destination,departureDate,scheduledDepartureUtc} = read.source.identity;
    const occurrence = findPublishedGateOccurrence(current.roster,
      {flight,origin,destination,departureDate,scheduledDepartureUtc}, current.events);
    if (!occurrence || origin === destination) return unavailable;
    // Only the scoped digest is persisted. No session or flight in the hint.
    const audience = createHash('sha256').update(JSON.stringify([
      'native-gate-audience-v1',identity.ownerId,scope.installationId,scope.eventKey,authority.session,authority.epoch,
    ])).digest('hex');
    if (expected.audience && expected.audience !== audience) return {status:'cancelled'};
    return {...fresh,audience,authority,occurrence};
  }
  async function dispatchGateStatus(readSourceState, scope, job, lockSession, binding) {
    if (!job.gateSource) return isNativeGateEvent(scope.eventKey) ? 'cancelled' : 'confirmed';
    if (gateTargetsEnabled === true && !job.gateSource.audience) return 'unavailable';
    const decision = await gateDecision(readSourceState, scope, { ...job.gateSource, expiresAt: job.expiresAt }, lockSession, binding);
    return decision.status;
  }
  return {
    async enqueue(raw, timing) {
      if (enabled !== true) return {state:'disabled',received:null};
      const scope = scoped(raw), scheduledAt = timing?.scheduledAt, expiresAt = timing?.expiresAt;
      if (!Number.isSafeInteger(scheduledAt) || !Number.isSafeInteger(expiresAt) || scheduledAt >= expiresAt) {
        throw queueError('NATIVE_INVALID_DELIVERY_WINDOW',400);
      }
      const isGate = isNativeGateEvent(scope.eventKey);
      const gateSourceKey = raw?.gateSourceKey;
      if (isGate ? !validNativeGateSource(gateSourceKey) : gateSourceKey !== undefined) {
        throw queueError('NATIVE_INVALID_GATE_SOURCE',400);
      }
      try {
        return await withNativeDeliveryState(db,scope,async ({binding,job,allowCreate,readSourceState,lockSession,save}) => {
          checkJob(job);
          if (job) {
            if (job.scheduledAt !== scheduledAt || job.expiresAt !== expiresAt
              || job.gateSource?.gateSourceKey !== gateSourceKey) throw queueError('NATIVE_DELIVERY_EVENT_REUSED',409);
            return {id:job.id,state:job.state,received:null};
          }
          if (binding?.active !== true) return {state:'blocked',received:null};
          if (!allowCreate) return {state:'expired',received:null};
          let gateSource;
          if (isGate) {
            const proof = await gateDecision(readSourceState, scope, { gateSourceKey, expiresAt }, lockSession, binding);
            // Roll back the new outbox placeholder if this source cannot admit a job.
            if (proof.status !== 'confirmed' || expiresAt <= now()) throw gateNotConfirmed;
            gateSource = { gateSourceKey, observedAt: proof.observedAt, revision: proof.revision };
            if (proof.audience) gateSource.audience = proof.audience;
          }
          const id = randomUUID();
          const revisions = Object.fromEntries(BINDING_FIELDS.map(field => [field,binding[field]]));
          await save({schema:1,id,state:'queued',scheduledAt,expiresAt,claimId:null,...revisions,gateSource});
          return {id,state:'queued',received:null};
        },()=>expiresAt > now());
      } catch (error) {
        if (error !== gateNotConfirmed) throw error;
        return { state: 'blocked', received: null };
      }
    },

    // Read-only host primitive, not a route. Only hint comes from the device.
    // The host authenticates raw and supplies current, owner-scoped sources
    // from storage (no provider fetch). Each candidate is only a lookup key.
    // Recheck the delivery, source, session and roster under
    // the registry locks at receipt AND again on tap. Never decode a push as
    // a flight, accept client event keys or scan the account outbox.
    async readGateTarget(raw, hint) {
      if (enabled !== true || gateTargetsEnabled !== true || typeof listGateSources !== 'function'
        || typeof lockGateSource !== 'function' || typeof lockAuthorizedRoster !== 'function') return null;
      if (!hint || hint.kind !== 'crewcheck-update-v1' || !validNativeDeliveryId(hint.eventId)
        || typeof hint.expiresAt !== 'string' || !/^[1-9]\d{0,15}$/.test(hint.expiresAt)
        || Object.keys(hint).some(k => !['kind','eventId','expiresAt'].includes(k))) return null;
      const id = hint.eventId, expiresAt = Number(hint.expiresAt);
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= now()) return null;
      const scope = Object.freeze({identity: Object.freeze({...scoped(raw).identity}), installationId: raw?.installationId});
      const session = raw?.sessionId, sessionExpiresAt = raw?.sessionExpiresAt;
      const validId = x => typeof x === 'string' && /^[A-Za-z0-9_-]{8,160}$/.test(x);
      if (!validId(scope.identity.ownerId) || !validId(scope.installationId)
        || typeof scope.identity.email !== 'string' || !scope.identity.email.includes('@') || scope.identity.email.length > 254
        || typeof session !== 'string' || !/^watch1_[a-f0-9]{64}$/.test(session)
        || !Number.isSafeInteger(sessionExpiresAt) || sessionExpiresAt < expiresAt) return null;
      const sources = await listGateSources(scope);
      // Bounded point reads. Reject overflow or conflicting candidate changes
      // for the same occurrence rather than picking the first one.
      if (!Array.isArray(sources) || sources.length > 8) return null;
      const candidates = new Map();
      for (const source of sources) {
        const candidate = nativeGateEvent(source, scope.identity.ownerId, now());
        if (!candidate) continue;
        if (candidates.has(candidate.gateSourceKey) && candidates.get(candidate.gateSourceKey) !== candidate.eventKey) return null;
        candidates.set(candidate.gateSourceKey, candidate.eventKey);
      }
      for (const [gateSourceKey, eventKey] of candidates) {
        if (expiresAt <= now()) return null;
        const target = await withNativeDeliveryState(db, {...scope,eventKey}, async ({binding,job,readSourceState,lockSession}) => {
          checkJob(job);
          if (job?.id !== id || !job.claimId || job.expiresAt !== expiresAt || job.scheduledAt > now()
            || !['dispatching','uncertain','accepted_unconfirmed'].includes(job.state)
            || job.gateSource?.gateSourceKey !== gateSourceKey || !bindingMatches(binding,job)) return null;
          if (!job.gateSource.audience) return null;
          const decision = await gateDecision(readSourceState, {...scope,eventKey},
            {...job.gateSource,expiresAt}, lockSession, binding);
          if (decision.status !== 'confirmed' || decision.observedAt !== job.gateSource.observedAt
            || decision.revision !== job.gateSource.revision || decision.authority?.session !== session
            || decision.authority.expiresAt > sessionExpiresAt || job.scheduledAt > now()) return null;
          const {occurrence} = decision;
          return {flight:radarFlightId(occurrence.flight),origin:occurrence.origin,destination:occurrence.destination,
            departureDate:occurrence.departureDate,scheduledDepartureUtc:occurrence.scheduledDepartureUtc,
            expiresAt:new Date(expiresAt).toISOString()};
        });
        if (target) return expiresAt > now() ? target : null;
      }
      return null;
    },

    authorityFor(raw) {
      if (enabled !== true) return async () => undefined;
      const scope = scoped(raw);
      return async (id, attempt) => {
        if (!validNativeDeliveryId(id) || typeof attempt !== 'function' || typeof protection?.open !== 'function') return;
        // Commit a one-shot claim first. An unknown commit or a restarted worker
        // must never turn a dispatching job back into queued work.
        const claimId = await withNativeDeliveryState(db,scope,async ({binding,job,readSourceState,lockSession,save}) => {
          checkJob(job);
          if (job?.id !== id || job.state !== 'queued') return null;
          const time = now();
          if (job.expiresAt <= time) { await save({...job,state:'expired'}); return null; }
          if (job.scheduledAt > time) return null;
          if (!bindingMatches(binding,job)) { await save({...job,state:'cancelled'}); return null; }
          if (job.gateSource || isNativeGateEvent(scope.eventKey)) {
            const status = await dispatchGateStatus(readSourceState, scope, job, lockSession, binding);
            if (job.expiresAt <= now()) { await save({...job,state:'expired'}); return null; }
            if (status === 'cancelled') await save({...job,state:'cancelled'});
            if (status !== 'confirmed') return null;
          }
          const claimId = randomUUID();
          await save({...job,state:'dispatching',claimId});
          return claimId;
        });
        if (!claimId) return;

        // Reacquire authority after the durable claim. The bounded sender runs
        // under the locks so a competing revoke/rotation cannot overtake it.
        await withNativeDeliveryState(db,scope,async ({binding,job,readSourceState,lockSession,save,openToken}) => {
          checkJob(job);
          if (job?.id !== id || job.state !== 'dispatching' || job.claimId !== claimId) return;
          const time = now();
          if (job.expiresAt <= time) { await save({...job,state:'expired'}); return; }
          if (!bindingMatches(binding,job) || job.scheduledAt > time) { await save({...job,state:'cancelled'}); return; }
          if (job.gateSource || isNativeGateEvent(scope.eventKey)) {
            const status = await dispatchGateStatus(readSourceState, scope, job, lockSession, binding);
            if (job.expiresAt <= now()) { await save({...job,state:'expired'}); return; }
            if (status === 'cancelled') await save({...job,state:'cancelled'});
            // A returned unavailability is before token access and any provider
            // attempt. A thrown SQL error rolls back instead, retaining the claim.
            if (status === 'unavailable') await save({...job,state:'queued',claimId:null});
            if (status !== 'confirmed') return;
          }
          let token;
          try { token = openToken(protection); }
          catch { await save({...job,state:'cancelled'}); return; }
          let outcome;
          try {
            outcome = await attempt({id,project:NATIVE_PROJECT,package:NATIVE_PACKAGE,token,
              scheduledAt:job.scheduledAt,expiresAt:job.expiresAt});
          } catch { /* The state remains ineligible when the provider outcome is unknown. */ }
          const confirmedOutcome = outcome?.received === null && TERMINAL_RESULTS.has(outcome.state)
            && outcome.providerAccepted === (outcome.state === 'accepted_unconfirmed');
          const state = confirmedOutcome ? outcome.state : 'uncertain';
          await save({...job,state});
        });
      };
    },
  };
}
