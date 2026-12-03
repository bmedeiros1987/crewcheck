package com.crewcheck.app;

import java.util.HashMap;
import java.util.Map;

public final class NativePushDeliveryHintFixture {
    private static final String ID = "12345678-1234-43ab-8abd-1234567890ab";
    private static final long NOW = 1796267540000L, EXP = NOW + 60000;
    private static int cases;
    private static Map<String,String> data(String id, String expiry) {
        return Map.of("kind", "crewcheck-update-v1", "eventId", id, "expiresAt", expiry);
    }
    private static void check(boolean pass, String label) {
        cases++;
        if (!pass) throw new AssertionError(label);
    }
    private static NativePushSession.State state(String installation, String owner, String token, long gen, long rev) {
        return new NativePushSession.State(installation, owner, token, gen, rev);
    }
    private static boolean match(NativePushDeliveryHint hint, long now, NativePushSession.State a, NativePushSession.State b) {
        return NativePushDeliveryHint.matchesResolvedBinding(hint, ID, EXP, now, a, b);
    }
    public static void main(String[] args) {
        Map<String,String> input = new HashMap<>(data(ID, Long.toString(EXP)));
        NativePushDeliveryHint hint = NativePushDeliveryHint.parse(input, false, NOW);
        check(hint != null && hint.eventId.equals(ID) && hint.expiresAtMs == EXP, "sender sample");
        input.put("url", "not-accepted");
        check(NativePushDeliveryHint.parse(input, false, NOW) == null, "additional URL");
        input.remove("url"); input.put("eventId", "later mutation");
        check(hint.eventId.equals(ID), "copied immutable primitive");
        check(NativePushDeliveryHint.parse(data(ID, Long.toString(EXP)), true, NOW) == null, "auto-display envelope");
        for (String invalid : new String[]{"", "abc", ID.toUpperCase(java.util.Locale.ROOT),
                ID.replace("-43ab-", "-13ab-"), ID.replace("-8abd-", "-7abd-")}) {
            check(NativePushDeliveryHint.parse(data(invalid, Long.toString(EXP)), false, NOW) == null, "id");
        }
        for (String invalid : new String[]{"0", "-1", "0" + EXP, "+" + EXP, EXP + " ", "1e15",
                "9007199254740992", "99999999999999999999999", Long.toString(NOW)}) {
            check(NativePushDeliveryHint.parse(data(ID, invalid), false, NOW) == null, "expiry");
        }
        check(NativePushDeliveryHint.parse(null, false, NOW) == null, "missing data");
        check(NativePushDeliveryHint.parse(data(ID, Long.toString(EXP)), false, -1) == null, "unusable clock");
        check(NativePushDeliveryHint.parse(Map.of("kind","wrong","eventId",ID,"expiresAt",Long.toString(EXP)), false, NOW) == null, "wrong version");
        NativePushSession.State s = state("qa-installation", "owner-A", "fake-token", 3, 8);
        check(match(hint, NOW, s, s), "candidate eligible under unchanged authority (not a display grant)");
        for (NativePushSession.State changed : new NativePushSession.State[]{
                null, state("different", "owner-A", "fake-token", 3, 8),
                state("qa-installation", "owner-B", "fake-token", 3, 8),
                state("qa-installation", "", "", 4, 0),
                state("qa-installation", "owner-A", "fake-token", 4, 8),
                state("qa-installation", "owner-A", "rotated", 3, 8),
                state("qa-installation", "owner-A", "fake-token", 3, 9)}) {
            check(!match(hint, NOW, s, changed), "stale authority");
        }
        check(!match(hint, EXP, s, s), "expired during resolution");
        check(!NativePushDeliveryHint.matchesResolvedBinding(hint, ID, EXP+1, NOW, s, s), "different server expiry");
        check(!NativePushDeliveryHint.matchesResolvedBinding(hint, ID.replace("-1234-", "-ffff-"), EXP, NOW, s, s), "different server event");
        System.out.println("NativePushDeliveryHintFixture: " + cases + " checks passed");
    }
}
