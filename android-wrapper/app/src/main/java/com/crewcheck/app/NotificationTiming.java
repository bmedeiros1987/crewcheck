package com.crewcheck.app;

/** Pure timing boundaries used by the actual broadcast receivers. */
public final class NotificationTiming {
    /** Alarm clock limit; also the point after which a reminder must say that it is late. */
    public static final long ON_TIME_MILLIS = 120_000L;
    /** Without the exact-alarm grant Android may deliver a reminder up to one hour late.
     * Dropping those silently looked like a working reminder that never arrived. */
    public static final long REMINDER_GRACE_MILLIS = 60 * 60_000L;
    private NotificationTiming() {}
    public static boolean shouldAttempt(long scheduledAt, long now, boolean permission) {
        return permission && scheduledAt > 0 && now >= scheduledAt && now - scheduledAt <= ON_TIME_MILLIS;
    }
    public static boolean shouldRemind(long scheduledAt, long now) {
        return scheduledAt > 0 && now >= scheduledAt && now - scheduledAt <= REMINDER_GRACE_MILLIS;
    }
    public static boolean late(long scheduledAt, long now) {
        return now - scheduledAt > ON_TIME_MILLIS;
    }
}
