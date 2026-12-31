package com.crewcheck.app;

import android.content.Context;
import android.content.SharedPreferences;
import com.google.firebase.FirebaseApp;
import com.google.firebase.FirebaseOptions;
import com.google.firebase.messaging.FirebaseMessaging;
import java.util.UUID;
import org.json.JSONObject;

/** Dormant enrollment adapter. No automatic initialization, permission prompts or sender. */
public final class NativePushRuntime {
    private static final Object LOCK = new Object();
    // A failed synchronous persistence operation never authorizes a later request in this process.
    private static boolean storageUnconfirmed;
    private NativePushRuntime() {}
    private static NativePushSession session(Context context) {
        SharedPreferences prefs = context.getSharedPreferences("crewcheck-native-push-v1", Context.MODE_PRIVATE);
        return new NativePushSession(new NativePushSession.Store() {
            public NativePushSession.State read() {
                String id = prefs.getString("installation", "");
                if (id.isEmpty()) {
                    id = UUID.randomUUID().toString();
                    if (!prefs.edit().putString("installation", id).commit()) { storageUnconfirmed = true; return null; }
                }
                return new NativePushSession.State(id, prefs.getString("owner", ""), prefs.getString("token", ""), prefs.getLong("generation", 0), prefs.getLong("tokenRevision", 0),
                    prefs.getLong("rotationRevision", 0), prefs.getBoolean("tokenDirty", true), prefs.getString("retiredOwner", ""),
                    prefs.getLong("retiredGeneration", 0), prefs.getLong("retiredTokenRevision", 0));
            }
            public boolean commit(NativePushSession.State state) {
                boolean committed = prefs.edit().putString("owner", state.ownerId).putString("token", state.token)
                    .putLong("generation", state.generation).putLong("tokenRevision", state.tokenRevision)
                    .putLong("rotationRevision", state.rotationRevision).putBoolean("tokenDirty", state.tokenDirty)
                    .putString("retiredOwner", state.retiredOwnerId).putLong("retiredGeneration", state.retiredGeneration)
                    .putLong("retiredTokenRevision", state.retiredTokenRevision).commit();
                if (!committed) storageUnconfirmed = true;
                return committed;
            }
        }, NativePushPolicy.configured());
    }
    public static boolean scope(Context context, String owner) {
        if (!NativePushPolicy.configured()) return false;
        synchronized (LOCK) { return !storageUnconfirmed && session(context).scope(owner); }
    }
    public static boolean requestToken(Context context, Runnable onReady) {
        if (!NativePushPolicy.configured() || !"com.crewcheck.app".equals(context.getPackageName())) return false;
        synchronized (LOCK) {
            if (storageUnconfirmed) return false;
            NativePushSession nativeSession = session(context);
            NativePushSession.State before = nativeSession.read();
            if (before == null || before.ownerId.isEmpty() || !before.retiredOwnerId.isEmpty()) return false;
            if (!nativeSession.rotationHint()) { storageUnconfirmed = true; return false; }
            NativePushSession.State captured = nativeSession.read();
            if (captured == null) return false;
            FirebaseApp app;
            try { app = FirebaseApp.getInstance(); }
            catch (IllegalStateException absent) {
                app = FirebaseApp.initializeApp(context.getApplicationContext(), new FirebaseOptions.Builder()
                    .setProjectId(NativePushPolicy.PROJECT_ID).setGcmSenderId(NativePushPolicy.SENDER_ID)
                    .setApplicationId(NativePushPolicy.APP_ID).setApiKey(NativePushPolicy.PUBLIC_API_KEY).build());
            }
            if (app == null || !NativePushPolicy.PROJECT_ID.equals(app.getOptions().getProjectId())
                    || !NativePushPolicy.APP_ID.equals(app.getOptions().getApplicationId())) return false;
            // Auto-init stays false. Explicit enrollment alone may request a token after future review.
            FirebaseMessaging.getInstance().setAutoInitEnabled(false);
            FirebaseMessaging.getInstance().getToken().addOnSuccessListener(value -> {
                synchronized (LOCK) { if (!storageUnconfirmed) session(context).requested(captured, value); }
                // Payload-free completion; a stale request cannot write token
                // state, and the client will reread and enforce current scope.
                if (onReady != null) onReady.run();
            }).addOnFailureListener(error -> { if (onReady != null) onReady.run(); });
            return true; // Request accepted, not registered or delivered.
        }
    }
    public static void rotated(Context context) {
        if (!NativePushPolicy.configured()) return;
        synchronized (LOCK) {
            if (!storageUnconfirmed && !session(context).rotationHint()) storageUnconfirmed = true;
        }
    }
    public static boolean acknowledgeRetirement(Context context, String installationId, String ownerId, String generation, String tokenRevision) {
        if (!NativePushPolicy.configured()) return false;
        try {
            synchronized (LOCK) {
                return !storageUnconfirmed && session(context).acknowledgeRetirement(installationId, ownerId,
                    Long.parseLong(generation), Long.parseLong(tokenRevision));
            }
        } catch (Exception ignored) { return false; }
    }
    public static String snapshot(Context context) {
        try {
            JSONObject result = new JSONObject().put("enabled", NativePushPolicy.configured()).put("received", JSONObject.NULL);
            if (!NativePushPolicy.configured()) return result.toString();
            synchronized (LOCK) {
                if (storageUnconfirmed) return result.put("storageUnconfirmed", true).toString();
                NativePushSession.State state = session(context).read();
                if (state != null) result.put("installationId", state.installationId).put("ownerId", state.ownerId)
                    .put("generation", Long.toString(state.generation)).put("tokenRevision", Long.toString(state.tokenRevision))
                    .put("rotationRevision", Long.toString(state.rotationRevision)).put("tokenDirty", state.tokenDirty)
                    .put("token", state.tokenDirty ? "" : state.token)
                    .put("retiredOwnerId", state.retiredOwnerId).put("retiredGeneration", Long.toString(state.retiredGeneration))
                    .put("retiredTokenRevision", Long.toString(state.retiredTokenRevision));
            }
            return result.toString();
        } catch (Exception ignored) { return "{\"enabled\":false,\"received\":null}"; }
    }
}
