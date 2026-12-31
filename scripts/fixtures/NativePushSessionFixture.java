import com.crewcheck.app.NativePushSession;
import com.crewcheck.app.NativePushPolicy;
public class NativePushSessionFixture {
    static int cases;
    static void check(boolean value) { if (!value) throw new AssertionError("case " + cases); cases++; }
    public static void main(String[] args) {
        final NativePushSession.State[] state = {new NativePushSession.State("fake-installation", "", "", 0, 0)};
        final boolean[] fail = {false};
        NativePushSession.Store store = new NativePushSession.Store() {
            public NativePushSession.State read() { return state[0]; }
            public boolean commit(NativePushSession.State next) { if (fail[0]) return false; state[0] = next; return true; }
        };
        NativePushSession off = new NativePushSession(store, false);
        check(!NativePushPolicy.ENABLED && !NativePushPolicy.configured());
        check(off.read() == null && !off.scope("A") && !off.rotationHint() && !off.requested(state[0], "FAKE_SYNTHETIC_TOKEN_1234"));
        check(state[0].generation == 0);
        NativePushSession session = new NativePushSession(store, true);
        check(session.scope("A")); long a = state[0].generation;
        NativePushSession.State capturedA = session.read();
        check(session.requested(capturedA, "FAKE_SYNTHETIC_TOKEN_A_1234")); NativePushSession.State prior = state[0];
        check(session.current(prior) && !prior.tokenDirty);
        check(session.scope("A") && state[0].generation == a); // JWT renewal
        check(session.rotationHint() && state[0].tokenDirty && state[0].token.equals(prior.token));
        check(!session.current(prior) && !session.requested(prior, "FAKE_LATE_REQUEST_TOKEN_1234"));
        NativePushSession.State hint = session.read();
        check(session.requested(hint, "FAKE_SYNTHETIC_TOKEN_A_5678") && state[0].tokenRevision == 2);
        NativePushSession.State rotated = state[0];
        check(!session.scope("B")); // direct owner takeover forbidden
        check(session.scope("") && state[0].token.isEmpty());
        check(!session.requested(rotated, "FAKE_LATE_REQUEST_TOKEN_1234"));
        check(!session.scope("B")); // retirement survives process restart
        session = new NativePushSession(store, true);
        check(state[0].retiredOwnerId.equals("A") && state[0].retiredGeneration == a && state[0].retiredTokenRevision == 2);
        check(!session.acknowledgeRetirement("fake-installation", "B", a, 2));
        check(!session.acknowledgeRetirement("fake-installation", "A", a, 1));
        fail[0] = true; check(!session.acknowledgeRetirement("fake-installation", "A", a, 2)); fail[0] = false;
        check(!session.scope("B"));
        check(session.acknowledgeRetirement("fake-installation", "A", a, 2));
        check(session.scope("B")); NativePushSession.State capturedB = session.read();
        // A delayed installation-wide callback has no raw token authority, even in B.
        check(session.rotationHint() && state[0].token.isEmpty() && state[0].tokenRevision == 0);
        check(!session.requested(capturedB, "FAKE_STALE_REQUEST_TOKEN_1234"));
        check(!session.requested(capturedA, "FAKE_STALE_REQUEST_TOKEN_1234"));
        check(session.requested(session.read(), "FAKE_SYNTHETIC_TOKEN_B_1234"));
        check(!session.requested(session.read(), "bad token"));
        check(session.rotationHint()); NativePushSession.State beforeSame = session.read();
        check(session.requested(beforeSame, beforeSame.token) && !state[0].tokenDirty && state[0].tokenRevision == 1);
        fail[0] = true; check(!session.scope("")); fail[0] = false;
        check(session.scope("") && state[0].token.isEmpty());
        long b = state[0].retiredGeneration;
        check(session.acknowledgeRetirement("fake-installation", "B", b, 1));
        check(session.scope("A")); long nextA = state[0].generation;
        // No token arrived: still require a retirement barrier, including revision zero.
        check(session.scope("") && state[0].retiredTokenRevision == 0);
        check(!session.scope("B"));
        check(session.acknowledgeRetirement("fake-installation", "A", nextA, 0));
        check(session.scope("B"));
        check(!session.scope("wrong owner@"));
        System.out.println("PASS native enrollment state: " + cases + " synthetic cases; no SDK/network/device");
    }
}
