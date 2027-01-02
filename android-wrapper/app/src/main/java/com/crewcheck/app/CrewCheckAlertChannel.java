package com.crewcheck.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationChannelGroup;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

/** Shipping reminder channel. Its settings belong to the user after creation. */
final class CrewCheckAlertChannel {
    static final String ID = "crewcheck_alerts";
    static final String RAW_NAME = "crewcheck_high_low";

    private CrewCheckAlertChannel() {}

    private static NotificationManager manager(Context context) {
        return (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
    }

    static synchronized NotificationChannel ensure(Context context) {
        try {
            NotificationManager service = manager(context);
            if (service == null) return null;
            NotificationChannel existing = service.getNotificationChannel(ID);
            if (existing != null) return existing;
            // Never pin an unresolvable URI or a substitute sound to a new channel.
            String pkg = context.getPackageName();
            if (context.getResources().getIdentifier(RAW_NAME, "raw", pkg) == 0) return null;
            NotificationChannel channel = new NotificationChannel(ID, "Alertas CrewCheck", NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("Escala, saída inteligente, calendário e lembretes do CrewCheck.");
            channel.setSound(Uri.parse("android.resource://" + pkg + "/raw/" + RAW_NAME),
                    new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            service.createNotificationChannel(channel);
            return service.getNotificationChannel(ID);
        } catch (RuntimeException unavailable) {
            return null;
        }
    }

    static boolean enabled(NotificationManager service, NotificationChannel channel) {
        if (channel == null || channel.getImportance() == NotificationManager.IMPORTANCE_NONE) return false;
        if (Build.VERSION.SDK_INT >= 28 && channel.getGroup() != null) {
            NotificationChannelGroup group = service.getNotificationChannelGroup(channel.getGroup());
            if (group != null && group.isBlocked()) return false;
        }
        return true;
    }

    static boolean soundEnabled(NotificationChannel channel) {
        return channel != null && channel.getImportance() >= NotificationManager.IMPORTANCE_DEFAULT
                && channel.getSound() != null && !Uri.EMPTY.equals(channel.getSound());
    }

    static boolean canPost(Context context) {
        try {
            if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) return false;
            NotificationManager service = manager(context);
            return service != null && service.areNotificationsEnabled() && enabled(service, ensure(context));
        } catch (RuntimeException unavailable) {
            return false;
        }
    }

    /** Only called from the explicit settings action. Never recreate a missing channel here. */
    static boolean openSettings(Context context) {
        try {
            NotificationManager service = manager(context);
            if (service != null && service.areNotificationsEnabled() && service.getNotificationChannel(ID) != null) {
                context.startActivity(new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName())
                        .putExtra(Settings.EXTRA_CHANNEL_ID, ID));
                return true;
            }
        } catch (RuntimeException unavailable) { /* OEM may offer only app notification settings. */ }
        try {
            context.startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, context.getPackageName()));
            return true;
        } catch (RuntimeException unavailable) {
            return false;
        }
    }
}
