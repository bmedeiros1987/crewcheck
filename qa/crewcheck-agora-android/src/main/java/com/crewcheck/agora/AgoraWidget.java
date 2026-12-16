package com.crewcheck.agora;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.text.format.DateFormat;
import java.util.Date;
import android.view.View;
import android.widget.RemoteViews;

public final class AgoraWidget extends AppWidgetProvider {
    static SharedPreferences prefs(Context c, int id) {
        return c.getSharedPreferences("agora_" + id, Context.MODE_PRIVATE);
    }
    static final String EDIT = "com.crewcheck.agora.EDIT";

    @Override public void onUpdate(Context c, AppWidgetManager manager, int[] ids) {
        for (int id : ids) render(c, manager, id);
    }
    @Override public void onReceive(Context c, Intent intent) {
        super.onReceive(c, intent);
        if (Intent.ACTION_TIME_CHANGED.equals(intent.getAction()) || Intent.ACTION_TIMEZONE_CHANGED.equals(intent.getAction())) {
            AppWidgetManager m = AppWidgetManager.getInstance(c);
            onUpdate(c, m, m.getAppWidgetIds(new ComponentName(c, AgoraWidget.class)));
        }
    }
    @Override public void onAppWidgetOptionsChanged(Context c, AppWidgetManager m, int id, android.os.Bundle options) {
        render(c, m, id);
    }
    @Override public void onDeleted(Context c, int[] ids) {
        for (int id : ids) c.deleteSharedPreferences("agora_" + id);
    }

    static boolean owns(Context c, AppWidgetManager m, int id) {
        var info = m.getAppWidgetInfo(id);
        return info != null && new ComponentName(c, AgoraWidget.class).equals(info.provider);
    }

    static void render(Context c, AppWidgetManager m, int id) {
        SharedPreferences p = prefs(c, id);
        long now = System.currentTimeMillis();
        long sessionStart = p.getLong("start", 0);
        long apz = sessionStart == 0 ? 0 : sessionStart + 50 * 60_000L;
        long pickupAt = sessionStart == 0 ? 0 : sessionStart + 10 * 60_000L;
        int ordinal = Math.max(0, Math.min(p.getInt("stage", 0), AgoraState.Stage.values().length - 1));
        var model = AgoraState.project(AgoraState.Stage.values()[ordinal],
            p.getBoolean("schedule", true), p.getBoolean("mobility", true), p.getBoolean("overnight", true),
            p.getBoolean("weather", false), "qa", "jpa",
            new AgoraState.Pickup("qa", "jpa", pickupAt, p.getBoolean("pickup", true)),
            apz, now, p.getInt("progress", 0));
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.agora_widget);
        v.setTextViewText(R.id.title, model.title());
        v.setTextViewText(R.id.next, model.next());
        v.setViewVisibility(R.id.next, model.next().isEmpty() ? View.GONE : View.VISIBLE);
        boolean detailed = m.getAppWidgetOptions(id).getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 172) >= 168;
        long displayTime = AgoraState.displayTime(AgoraState.Stage.values()[ordinal],
            p.getBoolean("schedule", true), apz, model);
        v.setTextViewText(R.id.event_clock, displayTime > 0
            ? "Horário do exemplo · " + DateFormat.getTimeFormat(c).format(new Date(displayTime)) : "");
        v.setViewVisibility(R.id.event_clock, displayTime > 0 ? View.VISIBLE : View.GONE);
        v.setTextViewText(R.id.weather, model.weather());
        v.setViewVisibility(R.id.weather, model.weather().isEmpty() || !detailed ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.route, model.progress() < 0 || !detailed ? View.GONE : View.VISIBLE);
        v.setProgressBar(R.id.route, 100, Math.max(0, model.progress()), false);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        v.setOnClickPendingIntent(R.id.card, PendingIntent.getActivity(c, id, new Intent(c, PreviewActivity.class).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id), flags));
        v.setOnClickPendingIntent(R.id.settings, PendingIntent.getActivity(c, id,
            new Intent(c, ConfigActivity.class).setAction(EDIT).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id), flags));
        m.updateAppWidget(id, v);
    }
}
