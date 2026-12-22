package com.crewcheck.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;

public class CrewCheckNotificationReceiver extends BroadcastReceiver {
    private static final String CHANNEL_ID = "crewcheck_alerts";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null) return;
        if (Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
        if (intent == null || !NotificationTiming.shouldRemind(intent.getLongExtra("scheduledAt", 0L), System.currentTimeMillis())) return;
        synchronized (NotificationLedger.LOCK) {
            String key=intent.getStringExtra("notificationKey");
            boolean claimed=LifeReminderLedger.lifeKey(key)
                    ? new LifeReminderAndroid(context).ledger().claim(key,intent.getStringExtra("notificationEpoch"),intent.getLongExtra("scheduledAt",0L))
                    : new NotificationLedgerAndroid(context).ledger().claim(key,intent.getStringExtra("notificationEpoch"),intent.getLongExtra("scheduledAt",0L));
            if (!claimed) return;
            ensureChannel(context);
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
            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O ? new Notification.Builder(context, CHANNEL_ID) : new Notification.Builder(context);
            builder.setContentTitle(title)
                    .setVisibility(Notification.VISIBILITY_PRIVATE)
                    .setContentText(body)
                    .setStyle(new Notification.BigTextStyle().bigText(body))
                    .setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setContentIntent(pi)
                    .setOnlyAlertOnce(true)
                    .setAutoCancel(true);
            NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) manager.notify(NotificationLedgerAndroid.TAG + intent.getStringExtra("notificationKey"), 0, builder.build());
        }
    }

    private static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "Alertas CrewCheck", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Escala, hora de sair, portão, status e próximo voo.");
        manager.createNotificationChannel(channel);
    }
}
