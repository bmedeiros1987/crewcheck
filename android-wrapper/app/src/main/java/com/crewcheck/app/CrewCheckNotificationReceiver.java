package com.crewcheck.app;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public class CrewCheckNotificationReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null) return;
        if (intent == null || !NotificationTiming.shouldRemind(intent.getLongExtra("scheduledAt", 0L), System.currentTimeMillis())) return;
        synchronized (NotificationLedger.LOCK) {
            if (!CrewCheckAlertChannel.canPost(context)) return;
            if (!new NotificationLedgerAndroid(context).ledger().claim(intent.getStringExtra("notificationKey"), intent.getStringExtra("notificationEpoch"), intent.getLongExtra("scheduledAt", 0L))) return;
            String title = intent == null ? "CrewCheck" : intent.getStringExtra("title");
            String body = intent == null ? "" : intent.getStringExtra("body");
            if (title == null || title.trim().isEmpty()) title = "CrewCheck";
            if (body == null) body = "";
            long scheduledAt = intent.getLongExtra("scheduledAt", 0L);
            if (NotificationTiming.late(scheduledAt, System.currentTimeMillis())) {
                String planned = new java.text.SimpleDateFormat("HH:mm", java.util.Locale.ROOT).format(new java.util.Date(scheduledAt));
                body = "Aviso atrasado, previsto para " + planned + ". " + body;
            }
            Intent open = new Intent(context, MainActivity.class);
            open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pi = PendingIntent.getActivity(context, 10837, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder builder = new Notification.Builder(context, CrewCheckAlertChannel.ID);
            builder.setContentTitle(title)
                    .setVisibility(Notification.VISIBILITY_PRIVATE)
                    .setContentText(body)
                    .setStyle(new Notification.BigTextStyle().bigText(body))
                    .setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setContentIntent(pi)
                    .setOnlyAlertOnce(true)
                    .setAutoCancel(true);
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager == null) return;
            try {
                manager.notify(NotificationLedgerAndroid.TAG + intent.getStringExtra("notificationKey"), 0, builder.build());
            } catch (RuntimeException revoked) {
                // Permission or channel can change during delivery. Never replay the claimed job.
            }
        }
    }
}
