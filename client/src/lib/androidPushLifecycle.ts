export type AndroidPushSnapshot = { enabled: boolean; installationId?: string; ownerId?: string; generation?: string; tokenRevision?: string; token?: string; tokenDirty?: boolean; rotationRevision?: string; retiredOwnerId?: string; retiredGeneration?: string; retiredTokenRevision?: string; storageUnconfirmed?: boolean };
export type AndroidPushHost = {
  nativePushStatus(): string;
  setNativePushSession(ownerHint: string): boolean;
  requestNativePushToken(): boolean;
  acknowledgeNativePushRetirement(installationId: string, ownerId: string, generation: string, tokenRevision: string): boolean;
};
type Identity = { ownerId: string; session: string } | null;
type RegistryIdentity = NonNullable<Identity>;
type RegistryOperation = {
  schema: 1; owner: string; installationId: string; mutationId: string;
  action: 'register' | 'rotate' | 'revoke'; generation: number; tokenRevision: number;
  expectedRevision: number; expectedConsentRevision: number; rejected?: boolean;
};
export type AndroidRegistryProtocolDependencies = {
  current(identity: RegistryIdentity): boolean;
  currentNative(snapshot: AndroidPushSnapshot, identity: RegistryIdentity): boolean;
  request(identity: RegistryIdentity, method: 'GET' | 'POST', installationId: string, body?: Record<string, unknown>): Promise<unknown>;
  lock<T>(installationId: string, run: () => Promise<T>): Promise<T>;
  journal: { read(key: string): unknown; write(key: string, value: unknown): void; remove(key: string): void };
  mutationId(): string;
};
const protocolError = () => { throw Error('ANDROID_PUSH_PROTOCOL_UNCONFIRMED'); };
const nativeCounter = (value: unknown, positive = false): number => {
  if (typeof value === 'string') {
    if (!/^(0|[1-9][0-9]{0,15})$/.test(value)) return protocolError();
    value = Number(value);
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < (positive ? 1 : 0)) return protocolError();
  return value;
};
const registryObject = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return protocolError();
  return value as Record<string, unknown>;
};
/** Unmounted client protocol. Journal contains operation metadata only, never
 * bearer or FCM token. A retained ID is reconciled, never replaced after an
 * uncertain commit. Caller must supply a cross-context exclusive lock. */
export function createAndroidRegistryProtocol(deps: AndroidRegistryProtocolDependencies) {
  const confirmed = new Map<string, { owner: string; generation: number; tokenRevision: number; token: string; revision: number; consentRevision: number }>();
  const key = (installationId: string) => `crewcheck_native_push_pending_v1:${encodeURIComponent(installationId)}`;
  const pending = (installationId: string): RegistryOperation | null => {
    const raw = deps.journal.read(key(installationId));
    if (raw === null || raw === undefined) return null;
    const value = registryObject(raw);
    const allowed = ['schema', 'owner', 'installationId', 'mutationId', 'action', 'generation', 'tokenRevision', 'expectedRevision', 'expectedConsentRevision', 'rejected'];
    if (Object.keys(value).some(name => !allowed.includes(name)) || value.schema !== 1 || typeof value.owner !== 'string'
      || value.installationId !== installationId || typeof value.mutationId !== 'string' || !/^[A-Za-z0-9_-]{8,160}$/.test(value.mutationId)
      || !['register', 'rotate', 'revoke'].includes(String(value.action)) || (value.rejected !== undefined && typeof value.rejected !== 'boolean')) return protocolError();
    for (const name of ['generation', 'tokenRevision', 'expectedRevision', 'expectedConsentRevision']) {
      if (typeof value[name] !== 'number') return protocolError();
      nativeCounter(value[name], name === 'generation' || name === 'tokenRevision');
    }
    return value as unknown as RegistryOperation;
  };
  const persist = (operation: RegistryOperation) => {
    deps.journal.write(key(operation.installationId), operation);
    if (JSON.stringify(pending(operation.installationId)) !== JSON.stringify(operation)) protocolError();
  };
  const retirementKey = (id: string) => `crewcheck_native_push_retirement_v1:${encodeURIComponent(id)}`;
  const retirement = (id: string) => {
    const raw = deps.journal.read(retirementKey(id));
    if (raw === null || raw === undefined) return null;
    const value = registryObject(raw);
    if (Object.keys(value).some(name => !['owner', 'installationId', 'generation', 'tokenRevision'].includes(name))
        || typeof value.owner !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(value.owner)
        || value.installationId !== id || typeof value.generation !== 'number' || typeof value.tokenRevision !== 'number') return protocolError();
    return { owner: value.owner, installationId:id, generation:nativeCounter(value.generation,true), tokenRevision:nativeCounter(value.tokenRevision) };
  };
  const snapshot = (value: AndroidPushSnapshot, identity: RegistryIdentity, pendingToken = false) => {
    if (!value.enabled || value.storageUnconfirmed || value.ownerId !== identity.ownerId || !value.installationId || !/^[A-Za-z0-9_-]{8,160}$/.test(value.installationId)) return protocolError();
    return { installationId: value.installationId, generation: nativeCounter(value.generation, true), tokenRevision: nativeCounter(value.tokenRevision, !pendingToken), token: value.token };
  };
  const readState = async (identity: RegistryIdentity, installationId: string) => {
    const result = registryObject(await deps.request(identity, 'GET', installationId));
    if (result.installationId !== installationId || result.registryConfirmed !== true || result.received !== null || typeof result.registered !== 'boolean') return protocolError();
    const revision = nativeCounter(result.revision), consentRevision = nativeCounter(result.consentRevision);
    if (revision === 0) {
      if (consentRevision !== 0 || result.registered || result.generation !== undefined || result.tokenRevision !== undefined) return protocolError();
      return { revision, consentRevision, registered: false, generation: 0, tokenRevision: 0 };
    }
    if (consentRevision < 1) return protocolError();
    return { revision, consentRevision, registered: result.registered, generation: nativeCounter(result.generation, true), tokenRevision: nativeCounter(result.tokenRevision, true) };
  };
  const apply = async (identity: RegistryIdentity, operation: RegistryOperation, token?: string, captured?: AndroidPushSnapshot) => {
    const active = operation.action !== 'revoke';
    const body: Record<string, unknown> = { action: operation.action, projectId: 'api-project-627296893301', package: 'com.crewcheck.app',
      installationId: operation.installationId, mutationId: operation.mutationId, expectedRevision: operation.expectedRevision,
      expectedConsentRevision: operation.expectedConsentRevision, generation: String(operation.generation), tokenRevision: String(operation.tokenRevision), consent: operation.action === 'register' };
    if (active) {
      if (!token || token.length < 20 || token.length > 4096 || /[\x00-\x20\x7f]/.test(token)) return protocolError();
      body.token = token;
    }
    if (active && (retirement(operation.installationId) || !deps.current(identity) || !captured || !deps.currentNative(captured, identity))) return protocolError();
    persist(operation); // durable ID/readback precedes every POST
    try {
      const result = registryObject(await deps.request(identity, 'POST', operation.installationId, body));
      if (result.registryConfirmed !== true || result.received !== null || result.installationId !== operation.installationId
        || result.mutationId !== operation.mutationId || result.generation !== operation.generation || result.tokenRevision !== operation.tokenRevision
        || result.revision !== operation.expectedRevision + 1 || result.consentRevision !== operation.expectedConsentRevision + (operation.action === 'rotate' ? 0 : 1)
        || result.registered !== active || result.revoked !== !active || typeof result.duplicate !== 'boolean') return protocolError();
      if (active && (!deps.current(identity) || retirement(operation.installationId) || !captured || !deps.currentNative(captured, identity))) return protocolError();
      deps.journal.remove(key(operation.installationId));
      if (pending(operation.installationId) !== null) return protocolError();
      if (active) confirmed.set(operation.installationId, { owner: identity.ownerId, generation: operation.generation, tokenRevision: operation.tokenRevision, token: token!, revision: result.revision as number, consentRevision: result.consentRevision as number });
      else confirmed.delete(operation.installationId);
      return { registered: active, revoked: !active };
    } catch (error) {
      const rejected = error as { status?: number; code?: string };
      if (rejected.status === 409 && rejected.code === 'NATIVE_REVISION_CHANGED') persist({ ...operation, rejected: true });
      throw Error('ANDROID_PUSH_REGISTRY_UNCONFIRMED');
    }
  };
  const fresh = (identity: RegistryIdentity, state: { revision: number; consentRevision: number }, native: { installationId: string; generation: number; tokenRevision: number }, action: RegistryOperation['action']): RegistryOperation => {
    if (state.revision === Number.MAX_SAFE_INTEGER || state.consentRevision === Number.MAX_SAFE_INTEGER) return protocolError();
    const mutationId = deps.mutationId(); if (!/^[A-Za-z0-9_-]{8,160}$/.test(mutationId)) return protocolError();
    return { schema: 1, owner: identity.ownerId, installationId: native.installationId, mutationId, action,
      generation: native.generation, tokenRevision: native.tokenRevision, expectedRevision: state.revision, expectedConsentRevision: state.consentRevision };
  };
  return {
    beginRetirement(value: AndroidPushSnapshot, identity: RegistryIdentity) {
      const native = snapshot(value, identity, true);
      const intent = { owner:identity.ownerId, installationId:native.installationId, generation:native.generation, tokenRevision:native.tokenRevision };
      const old = retirement(native.installationId);
      if (old && (old.owner !== intent.owner || old.generation !== intent.generation || old.tokenRevision > intent.tokenRevision)) return protocolError();
      deps.journal.write(retirementKey(native.installationId), intent);
      if (JSON.stringify(retirement(native.installationId)) !== JSON.stringify(intent)) return protocolError();
    },
    finishRetirement(value: AndroidPushSnapshot, identity: RegistryIdentity) {
      const native = snapshot(value, identity, true), intent = retirement(native.installationId);
      if (pending(native.installationId) || !intent || intent.owner !== identity.ownerId || intent.generation !== native.generation || intent.tokenRevision !== native.tokenRevision) return protocolError();
      deps.journal.remove(retirementKey(native.installationId));
      if (retirement(native.installationId)) return protocolError();
    },
    canActivate(installationId: string, identity: RegistryIdentity) {
      return deps.lock(installationId, async () => {
        if (!deps.current(identity) || retirement(installationId) || pending(installationId)) return false;
        return true;
      });
    },
    recoverRetirement(installationId: string, identity: RegistryIdentity) {
      const intent = retirement(installationId);
      if (!intent || intent.owner !== identity.ownerId) return null;
      return { enabled:true, ownerId:intent.owner, installationId, generation:String(intent.generation), tokenRevision:String(intent.tokenRevision) };
    },
    // Native ownership is only a hint. Restore existing consent exclusively from
    // a positive same-generation authenticated server proof, without a write.
    resume(value: AndroidPushSnapshot, identity: RegistryIdentity) {
      const native = snapshot(value, identity, true);
      return deps.lock(native.installationId, async () => {
        if (!deps.current(identity) || retirement(native.installationId) || pending(native.installationId)) return false;
        const state = await readState(identity, native.installationId);
        return deps.current(identity) && deps.currentNative(value,identity) && !retirement(native.installationId) && state.registered
          && state.generation === native.generation && native.tokenRevision >= state.tokenRevision;
      });
    },
    register(value: AndroidPushSnapshot, identity: RegistryIdentity, explicitConsent: boolean) {
      const native = snapshot(value, identity);
      if (value.tokenDirty !== false || value.retiredOwnerId) return Promise.reject(Error('ANDROID_PUSH_TOKEN_DIRTY'));
      return deps.lock(native.installationId, async () => {
        if (!deps.current(identity) || !deps.currentNative(value,identity) || retirement(native.installationId)) return protocolError();
        const old = pending(native.installationId);
        if (old && (old.owner !== identity.ownerId || old.action === 'revoke')) return protocolError();
        if (old && !old.rejected) {
          if (old.generation !== native.generation || old.tokenRevision !== native.tokenRevision) return protocolError();
          return apply(identity, old, native.token, value); // fixed-ID reconciliation only
        }
        const state = await readState(identity, native.installationId);
        if (state.generation > native.generation || (old && old.generation > native.generation)) return protocolError();
        if (!deps.current(identity) || !deps.currentNative(value,identity) || retirement(native.installationId)) return protocolError();
        const prior = confirmed.get(native.installationId);
        if (state.registered && prior?.owner === identity.ownerId && prior.generation === native.generation && prior.tokenRevision === native.tokenRevision
          && prior.token === native.token && prior.revision === state.revision && prior.consentRevision === state.consentRevision) return { registered: true, revoked: false };
        // A reopened process does not need to retransmit a matching version
        // or manufacture a new consent revision. The SDK read is still required
        // if local state was dirty; a changed token has a higher revision.
        if (!explicitConsent && state.registered && state.generation === native.generation
          && state.tokenRevision === native.tokenRevision) return { registered:true, revoked:false };
        const action = explicitConsent ? 'register' : state.registered && state.generation === native.generation && native.tokenRevision > state.tokenRevision ? 'rotate' : null;
        if (!action) return { registered: false, revoked: false };
        return apply(identity, fresh(identity, state, native, action), native.token, value);
      });
    },
    revoke(value: AndroidPushSnapshot, identity: RegistryIdentity) {
      const native = snapshot(value, identity, true);
      return deps.lock(native.installationId, async () => {
        const old = pending(native.installationId);
        if (old && old.owner !== identity.ownerId) return protocolError();
        if (old?.action === 'revoke' && !old.rejected) return apply(identity, old);
        const state = await readState(identity, native.installationId);
        // Fences a possibly late enrollment at the captured native generation.
        // A known CAS rejection may be replanned on the next explicit reconcile.
        if (state.generation > native.generation || (old && old.generation > native.generation)) return protocolError();
        const fence = { ...native, tokenRevision: Math.max(native.tokenRevision, state.tokenRevision, old?.tokenRevision || 0) };
        // Before a token ever arrived, a durable journal and owner GET both
        // prove no enrollment was admitted. Do not invent a positive revision.
        if (!old && state.revision > 0 && !state.registered && state.generation === native.generation && state.tokenRevision >= native.tokenRevision) return {registered:false, revoked:true};
        if (fence.tokenRevision === 0 && !old && state.revision === 0) return { registered:false, revoked:true };
        if (fence.tokenRevision === 0) return protocolError();
        return apply(identity, fresh(identity, state, fence, 'revoke'));
      });
    },
  };
}
export type AndroidPushDependencies = {
  target: EventTarget;
  identity(): Identity;
  host(): AndroidPushHost | undefined;
  // Contract only: no mounted native registry or default fetch implementation.
  register(snapshot: AndroidPushSnapshot, identity: NonNullable<Identity>, explicitConsent?: boolean): Promise<{ registered: boolean }>;
  revoke(snapshot: AndroidPushSnapshot, identity: NonNullable<Identity>): Promise<void>;
  beginRetirement(snapshot: AndroidPushSnapshot, identity: RegistryIdentity): void;
  finishRetirement(snapshot: AndroidPushSnapshot, identity: RegistryIdentity): void;
  recoverRetirement(installationId: string, identity: RegistryIdentity): AndroidPushSnapshot | null;
  canActivate(installationId: string, identity: RegistryIdentity): Promise<boolean>;
  resume(snapshot: AndroidPushSnapshot, identity: RegistryIdentity): Promise<boolean>;
};
/** Explicit enrollment, distinct from notification permission and Web Push. */
export function createAndroidPushLifecycle(deps: AndroidPushDependencies) {
  let operation = 0;
  let optedOwner: string | null = null;
  let pendingConsent = false;
  let disposed = false;
  type CapturedScope = { snapshot: AndroidPushSnapshot; identity: RegistryIdentity };
  let scope: CapturedScope | null = null;
  let revocation: CapturedScope | null = null;
  let revoking: Promise<boolean> | null = null;
  let refreshing = false;
  let resuming = false;
  let localUnconfirmed = false;
  const read = (): AndroidPushSnapshot | null => {
    try { const value = JSON.parse(deps.host()?.nativePushStatus() || 'null'); return value?.enabled === true ? value : null; }
    catch { return null; }
  };
  const sameScope = (identity: RegistryIdentity, captured: AndroidPushSnapshot, generation: number) => {
    const now = deps.identity(), native = read();
    return !disposed && !revocation && !localUnconfirmed && native !== null && !native.storageUnconfirmed && !native.retiredOwnerId &&
      generation === operation && now?.ownerId === identity.ownerId && now.session === identity.session
      && native.ownerId === captured.ownerId && native.installationId === captured.installationId && native.generation === captured.generation;
  };
  const same = (identity: RegistryIdentity, captured: AndroidPushSnapshot, generation: number) => {
    const native = read();
    return sameScope(identity, captured, generation) && native?.tokenDirty === false && native.rotationRevision === captured.rotationRevision
      && native.tokenRevision === captured.tokenRevision && native.token === captured.token;
  };
  const retired = (value: AndroidPushSnapshot, identity: RegistryIdentity): CapturedScope | null =>
    value.retiredOwnerId === identity.ownerId && value.installationId && value.retiredGeneration && value.retiredTokenRevision
      ? { snapshot:{ enabled:true, installationId:value.installationId, ownerId:value.retiredOwnerId, generation:value.retiredGeneration, tokenRevision:value.retiredTokenRevision }, identity }
      : null;
  const sameRetirement = (value: AndroidPushSnapshot | null, captured: CapturedScope) =>
    value && !value.storageUnconfirmed && value.installationId === captured.snapshot.installationId && !value.ownerId &&
    value.retiredOwnerId === captured.identity.ownerId && value.retiredGeneration === captured.snapshot.generation && value.retiredTokenRevision === captured.snapshot.tokenRevision;
  const retryRevocation = (): Promise<boolean> => {
    if (revoking) return revoking;
    if (!revocation) return Promise.resolve(!localUnconfirmed);
    let captured: CapturedScope = revocation;
    revoking = (async () => {
      await Promise.resolve();
      try {
        deps.beginRetirement(captured.snapshot, captured.identity);
        let native = read();
        if (native?.ownerId === captured.identity.ownerId && native.generation === captured.snapshot.generation) {
          // The previous attempt may have failed before persisting the native
          // tombstone. No remote revocation is treated as local proof.
          if (deps.host()?.setNativePushSession('') !== true) return false;
          native = read();
        }
        // A fresh SDK result may commit between the captured JS snapshot and
        // the synchronous native tombstone. Monotonically strengthen the
        // fence to the actual retired revision; never change owner/generation.
        const stronger = native && retired(native, captured.identity);
        if (stronger && stronger.snapshot.installationId === captured.snapshot.installationId &&
            stronger.snapshot.generation === captured.snapshot.generation &&
            nativeCounter(stronger.snapshot.tokenRevision) > nativeCounter(captured.snapshot.tokenRevision)) {
          deps.beginRetirement(stronger.snapshot, captured.identity);
          if (revocation === captured) revocation = stronger;
          captured = stronger;
        }
        if (!sameRetirement(native, captured)) {
          // Process death after a successful local acknowledgement but before
          // web journal removal: replay only with matching empty installation.
          if (!native || native.storageUnconfirmed || native.ownerId || native.retiredOwnerId
              || native.installationId !== captured.snapshot.installationId) return false;
        }
        await deps.revoke(captured.snapshot, captured.identity);
        native = read();
        if (sameRetirement(native, captured)) {
          if (deps.host()?.acknowledgeNativePushRetirement(captured.snapshot.installationId!, captured.identity.ownerId,
              captured.snapshot.generation!, captured.snapshot.tokenRevision!) !== true) return false;
          native = read();
        }
        if (!native || native.storageUnconfirmed || native.ownerId || native.retiredOwnerId
              || native.installationId !== captured.snapshot.installationId) return false;
        deps.finishRetirement(captured.snapshot, captured.identity);
        if (revocation === captured) revocation = null;
        localUnconfirmed = false;
        return true;
      } catch { return false; }
      finally { revoking = null; }
    })();
    return revoking;
  };
  const recover = (identity: RegistryIdentity, native: AndroidPushSnapshot): boolean => {
    try {
      const saved = native.installationId ? deps.recoverRetirement(native.installationId, identity) : null;
      const nativeRetired = retired(native, identity);
      if (!revocation && (nativeRetired || saved)) revocation = nativeRetired || { snapshot:saved!, identity };
      return Boolean(revocation);
    } catch { localUnconfirmed = true; return false; }
  };
  const invalidate = () => {
    operation++;
    optedOwner = null;
    pendingConsent = false;
    refreshing = false;
    const identity = deps.identity(), prior = read();
    const previousIdentity = scope?.identity || identity;
    const captured = previousIdentity && prior?.ownerId === previousIdentity.ownerId
      ? { snapshot: prior, identity: previousIdentity } : scope;
    scope = null;
    // Durable metadata only, before local tombstone. Retain old bearer in
    // process memory for the captured owner; never persist it.
    if (!revocation && captured) {
      revocation = captured;
      try { deps.beginRetirement(captured.snapshot, captured.identity); }
      catch { localUnconfirmed = true; }
    }
    if (prior?.ownerId) {
      try { if (deps.host()?.setNativePushSession('') !== true) localUnconfirmed = true; }
      catch { localUnconfirmed = true; }
    }
    if (identity && prior) recover(identity, prior);
    return retryRevocation();
  };
  const reconcile = async () => {
    const identity = deps.identity(), captured = read(), generation = ++operation;
    if (revocation || localUnconfirmed || captured?.storageUnconfirmed || captured?.retiredOwnerId) return 'unconfirmed';
    if (!identity || optedOwner !== identity.ownerId || !captured || captured.ownerId !== identity.ownerId) return 'inactive';
    if (captured.tokenDirty !== false || !captured.token) return 'token_pending';
    scope = { snapshot: captured, identity };
    try {
      const result = await deps.register(captured, identity, pendingConsent);
      if (!same(identity, captured, generation)) return 'stale';
      if (result.registered === true) pendingConsent = false;
      return result.registered === true ? 'registered' : 'unconfirmed';
    } catch { return 'unconfirmed'; }
  };
  const freshToken = async () => {
    if (refreshing) return 'token_pending';
    refreshing = true;
    try {
      if (deps.host()?.requestNativePushToken() !== true) { refreshing = false; return 'unconfirmed'; }
      // Native completion is a payload-free event. A synchronous test host can
      // also publish a fresh snapshot before returning.
      const latest = read();
      if (latest?.tokenDirty === false && latest.token) {
        refreshing = false;
        return await reconcile();
      }
      return 'token_pending';
    } catch { refreshing = false; return 'unconfirmed'; }
  };
  const activate = async (confirmed: boolean) => {
    let identity = deps.identity(), native = read();
    if (disposed || !confirmed || !identity || !native) return 'disabled';
    if (native.storageUnconfirmed) return 'unconfirmed';
    if (scope && scope.identity.ownerId !== identity.ownerId || native.ownerId && native.ownerId !== identity.ownerId) void invalidate();
    if (recover(identity, native) && !await retryRevocation()) return 'unconfirmed';
    if (!await retryRevocation()) return 'unconfirmed';
    identity = deps.identity(); native = read();
    if (!identity || !native) return 'disabled';
    if (native.storageUnconfirmed || native.retiredOwnerId || !native.installationId || localUnconfirmed) return 'unconfirmed';
    const generation = ++operation, intent = identity;
    try {
      if (!await deps.canActivate(native.installationId, identity)) return 'unconfirmed';
      const now = deps.identity();
      if (operation !== generation || now?.ownerId !== intent.ownerId || now.session !== intent.session || disposed) return 'stale';
      if (deps.host()?.setNativePushSession(identity.ownerId) !== true) return 'unconfirmed';
      optedOwner = identity.ownerId;
      pendingConsent = true;
      const captured = read();
      if (captured?.ownerId === identity.ownerId) scope = { snapshot: captured, identity };
      return await freshToken();
    } catch { optedOwner = null; pendingConsent = false; return 'unconfirmed'; }
  };
  const resume = async () => {
    const identity = deps.identity(), native = read();
    if (disposed || resuming || revocation || localUnconfirmed || !identity || !native || native.storageUnconfirmed || native.retiredOwnerId ||
        native.ownerId !== identity.ownerId || !native.installationId) return;
    resuming = true;
    const generation = ++operation;
    try {
      if (!await deps.resume(native, identity) || !sameScope(identity, native, generation)) return;
      optedOwner = identity.ownerId;
      pendingConsent = false;
      scope = { snapshot: native, identity };
      // Existing consent confirmed by server GET, not by owner hint or token.
      await freshToken();
    } catch { /* unknown binding never requests SDK token */ }
    finally { resuming = false; }
  };
  const changed = () => {
    const current = deps.identity(), native = read();
    if (native?.ownerId && native.ownerId !== current?.ownerId) void invalidate();
    if (current && native) recover(current, native);
    if (revocation) { void retryRevocation(); return; }
    if (localUnconfirmed || native?.retiredOwnerId || native?.storageUnconfirmed) return;
    // Explicit activation or positive server proof only.
    if (current && current.ownerId === optedOwner) {
      if (native?.tokenDirty || !native?.token) void freshToken();
      else void reconcile();
    } else void resume();
  };
  const tokenReady = () => { refreshing = false; if (!revocation && !localUnconfirmed) void reconcile(); };
  const storage = (event: Event) => { if ([null, 'crewcheck_auth_user', 'crewcheck_auth_token'].includes((event as StorageEvent).key)) changed(); };
  const listeners: Array<[string, EventListener]> = [
    ['crewcheck:auth-will-change', invalidate], ['crewcheck:auth-expired', invalidate],
    ['crewcheck:auth-changed', changed], ['crewcheck:native-ready', changed],
    ['crewcheck:native-push-token-ready', tokenReady], ['focus', changed], ['online', changed], ['storage', storage],
  ];
  listeners.forEach(([event, listener]) => deps.target.addEventListener(event, listener));
  return { activate, reconcile, revoke: invalidate, dispose: () => { disposed = true; operation++; optedOwner = null; pendingConsent = false; listeners.forEach(([event, listener]) => deps.target.removeEventListener(event, listener)); } };
}
