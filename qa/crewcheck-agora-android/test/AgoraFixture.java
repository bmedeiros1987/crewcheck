package com.crewcheck.agora;

public final class AgoraFixture {
    private static final long M = 60_000;
    private static final long NOW = (5 * 60 + 20) * M, PICKUP = (5 * 60 + 30) * M, APZ = (6 * 60 + 10) * M;
    private static AgoraState.Model hotel(AgoraState.Pickup pickup, long now, boolean mobility, boolean weather) {
        return AgoraState.project(AgoraState.Stage.HOTEL, true, mobility, true, weather, "a", "jpa",
            pickup, APZ, now, 54);
    }
    private static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    public static void main(String[] args) {
        var good = new AgoraState.Pickup("a", "jpa", PICKUP, true);
        check(hotel(good, NOW, true, false).until() - NOW == 10*M, "Count to shuttle, never APZ");
        check(hotel(null, NOW, true, false).next().contains("a confirmar"), "Missing shuttle");
        check(hotel(good, PICKUP, true, false).until() == 0, "Expired shuttle");
        check(hotel(new AgoraState.Pickup("b","jpa",PICKUP,true), NOW, true, false).until() == 0, "Other account");
        check(hotel(new AgoraState.Pickup("a","gru",PICKUP,true), NOW, true, false).until() == 0, "Other stay");
        check(hotel(new AgoraState.Pickup("a","jpa",PICKUP,false), NOW, true, false).until() == 0, "Unconfirmed shuttle");
        check(hotel(new AgoraState.Pickup("a","jpa",APZ,true), NOW, true, false).until() == 0, "APZ is not shuttle");
        check(hotel(good, NOW, false, false).progress() == -1, "Route disabled");
        check(hotel(good, NOW, true, false).weather().isEmpty(), "Weather opt-out");
        check(!hotel(good, NOW, true, true).weather().isEmpty(), "Weather opt-in");
        check(AgoraState.project(AgoraState.Stage.REST,true,true,true,false,"a","jpa",good,APZ,NOW,0).until() == 0,"No countdown on rest");
        System.out.println("11 widget scenarios passed");
    }
}
