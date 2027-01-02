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
        long before = NOW - 1;
        var approaching = AgoraState.project(AgoraState.Stage.BASE,true,true,true,false,"a","jpa",good,NOW,before,0);
        var expired = AgoraState.project(AgoraState.Stage.BASE,true,true,true,false,"a","jpa",good,NOW,NOW+1,0);
        check(AgoraState.displayTime(AgoraState.Stage.BASE,true,NOW,approaching)==NOW,"Fixed time before APZ");
        check(AgoraState.displayTime(AgoraState.Stage.BASE,true,NOW,expired)==NOW,"Same fixed time after APZ");
        check(AgoraState.displayTime(AgoraState.Stage.BASE,false,NOW,expired)==0,"Hidden schedule hides time");
        check(AgoraState.displayTime(AgoraState.Stage.HOTEL,true,APZ,hotel(null,NOW,true,false))==0,"Missing shuttle has no time");
        check(AgoraState.displayTime(AgoraState.Stage.HOTEL,true,APZ,hotel(good,NOW,true,false))==PICKUP,"Shuttle uses its own time");
        var A = new AgoraPreview.Context(0,true,true,true,true,true,true);
        var B = new AgoraPreview.Context(3,true,true,true,false,false,false);
        String template = "const nativeContext=" + AgoraPreview.MARKER + ";";
        String pageA = AgoraPreview.bind(template,A), pageB = AgoraPreview.bind(template,B);
        check(pageA.contains("\"stage\":0") && pageA.contains("\"weather\":true"),"Widget A stage and weather");
        check(pageB.contains("\"stage\":3") && pageB.contains("\"weather\":false") && pageB.contains("\"gate\":false"),"Widget B is isolated");
        check(AgoraPreview.bind(template,A).equals(pageA),"A remains unchanged after B");
        check(AgoraPreview.bind(template,null).equals(template),"Standalone preview neutral");
        System.out.println("20 widget scenarios passed");
    }
}
