package android.os;

/** JVM test double for ApplicationInfo's native construction timestamp only.
 * Never packaged. Alarm decisions continue to use their own clocks. */
public final class SystemClock {
    private SystemClock() {}
    public static long uptimeMillis() { return java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(System.nanoTime()); }
}
