package com.crewcheck.app;

/** Dormant token enrollment state. Owner hints and ACKs never authorize display. */
public final class NativePushSession {
    public interface Store { State read(); boolean commit(State next); }
    public static final class State {
        public final String installationId, ownerId, token, retiredOwnerId;
        public final long generation, tokenRevision, rotationRevision, retiredGeneration, retiredTokenRevision;
        public final boolean tokenDirty;
        public State(String installationId, String ownerId, String token, long generation, long tokenRevision) {
            this(installationId, ownerId, token, generation, tokenRevision, 0, true, "", 0, 0);
        }
        public State(String installationId, String ownerId, String token, long generation, long tokenRevision,
                     long rotationRevision, boolean tokenDirty, String retiredOwnerId, long retiredGeneration, long retiredTokenRevision) {
            this.installationId = installationId; this.ownerId = ownerId; this.token = token;
            this.generation = generation; this.tokenRevision = tokenRevision; this.rotationRevision = rotationRevision;
            this.tokenDirty = tokenDirty; this.retiredOwnerId = retiredOwnerId; this.retiredGeneration = retiredGeneration;
            this.retiredTokenRevision = retiredTokenRevision;
        }
    }
    private final Store store;
    private final boolean enabled;
    public NativePushSession(Store store, boolean enabled) { this.store = store; this.enabled = enabled; }
    public synchronized State read() { return enabled ? store.read() : null; }
    public synchronized boolean scope(String ownerId) {
        if (!enabled || ownerId == null || !ownerId.matches("[A-Za-z0-9_-]{0,160}")) return false;
        State old = store.read();
        if (old == null) return false;
        if (old.ownerId.equals(ownerId)) return true; // Same-account JWT renewal.
        if (!old.retiredOwnerId.isEmpty() || old.generation == Long.MAX_VALUE) return false;
        // A persistent retirement barrier precedes any switch, even if no token
        // has arrived. Only a confirmed registry reconciliation can clear it.
        if (!old.ownerId.isEmpty() && !ownerId.isEmpty()) return false;
        return store.commit(new State(old.installationId, ownerId, "", old.generation + 1, 0,
            old.rotationRevision, true, old.ownerId, old.ownerId.isEmpty() ? 0 : old.generation,
            old.ownerId.isEmpty() ? 0 : old.tokenRevision));
    }
    public synchronized boolean acknowledgeRetirement(String installationId, String ownerId, long generation, long tokenRevision) {
        State old = read();
        if (old == null || !old.ownerId.isEmpty() || old.retiredOwnerId.isEmpty()
                || !old.installationId.equals(installationId) || !old.retiredOwnerId.equals(ownerId)
                || old.retiredGeneration != generation || old.retiredTokenRevision != tokenRevision) return false;
        return store.commit(new State(old.installationId, "", "", old.generation, 0, old.rotationRevision, true, "", 0, 0));
    }
    /** FCM's installation-wide callback carries no captured account authority. */
    public synchronized boolean rotationHint() {
        State old = read();
        return old != null && old.rotationRevision < Long.MAX_VALUE &&
            store.commit(new State(old.installationId, old.ownerId, old.token, old.generation, old.tokenRevision,
                old.rotationRevision + 1, true, old.retiredOwnerId, old.retiredGeneration, old.retiredTokenRevision));
    }
    private boolean sameCapture(State now, State captured) {
        return now != null && captured != null && !now.ownerId.isEmpty() && now.retiredOwnerId.isEmpty()
            && now.installationId.equals(captured.installationId) && now.ownerId.equals(captured.ownerId)
            && now.generation == captured.generation && now.tokenRevision == captured.tokenRevision
            && now.rotationRevision == captured.rotationRevision && now.tokenDirty == captured.tokenDirty
            && now.token.equals(captured.token);
    }
    public synchronized boolean current(State captured) {
        State now = read();
        return sameCapture(now, captured) && !now.tokenDirty && !now.token.isEmpty();
    }
    public synchronized boolean requested(State captured, String value) {
        if (!enabled || value == null || value.length() < 20 || value.length() > 4096
                || value.chars().anyMatch(c -> c <= 32 || c == 127 || Character.isWhitespace(c))) return false;
        State now = read();
        if (!sameCapture(now, captured)) return false;
        boolean changed = !now.token.equals(value);
        if (changed && now.tokenRevision == Long.MAX_VALUE) return false;
        return store.commit(new State(now.installationId, now.ownerId, value, now.generation,
            now.tokenRevision + (changed ? 1 : 0), now.rotationRevision, false, "", 0, 0));
    }
}
