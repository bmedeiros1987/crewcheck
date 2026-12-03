package com.crewcheck.app;

import java.util.Map;
import java.util.regex.Pattern;

/** Decodes the data-only hint from the native sender. It never yields display authority. */
final class NativePushDeliveryHint {
    private static final Pattern ID = Pattern.compile(
        "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}");
    private static final Pattern EPOCH = Pattern.compile("[1-9][0-9]{0,15}");
    private static final long MAX_SAFE = 9007199254740991L;
    final String eventId;
    final long expiresAtMs;

    private NativePushDeliveryHint(String eventId, long expiresAtMs) {
        this.eventId = eventId;
        this.expiresAtMs = expiresAtMs;
    }

    static NativePushDeliveryHint parse(Map<String, String> data, boolean notificationPayload, long nowMs) {
        if (notificationPayload || data == null || data.size() != 3
                || nowMs <= 0 || nowMs >= MAX_SAFE || !"crewcheck-update-v1".equals(data.get("kind"))) return null;
        String id = data.get("eventId");
        String expiry = data.get("expiresAt");
        if (id == null || !ID.matcher(id).matches() || expiry == null || !EPOCH.matcher(expiry).matches()) return null;
        long end = Long.parseLong(expiry);
        return end > nowMs && end <= MAX_SAFE ? new NativePushDeliveryHint(id, end) : null;
    }

    /** This is a consistency check, not authentication, consent, a durable claim or a display grant. */
    static boolean matchesResolvedBinding(NativePushDeliveryHint hint, String resolvedEventId,
            long resolvedExpiryMs, long nowMs, NativePushSession.State captured,
            NativePushSession.State current) {
        return hint != null && nowMs > 0 && nowMs < hint.expiresAtMs
            && hint.eventId.equals(resolvedEventId) && hint.expiresAtMs == resolvedExpiryMs
            && captured != null && current != null
            && nonempty(captured.installationId) && captured.installationId.equals(current.installationId)
            && nonempty(captured.ownerId) && captured.ownerId.equals(current.ownerId)
            && nonempty(captured.token) && captured.token.equals(current.token)
            && captured.generation >= 0 && captured.generation == current.generation
            && captured.tokenRevision > 0 && captured.tokenRevision == current.tokenRevision;
    }

    private static boolean nonempty(String value) { return value != null && !value.isEmpty(); }
}
