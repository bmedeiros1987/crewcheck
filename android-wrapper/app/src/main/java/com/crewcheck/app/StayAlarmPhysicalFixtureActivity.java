package com.crewcheck.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.RingtoneManager;

/** Declared as launcher only by the dedicated CI debug overlay. No production
 * Activity, WebView, account store, API, credential or permission prompt runs. */
public final class StayAlarmPhysicalFixtureActivity extends android.app.Activity {
    @Override protected void onCreate(android.os.Bundle state){
        super.onCreate(state);
        if(!StayAlarmPhysicalFixture.enabled(this)){finish();return;}
        prepareSyntheticAlarmChannel(this);
        StayAlarmPhysicalFixture.show(this);
    }
    /** Called by the isolated launcher, not by a capability read or receipt. */
    private static void prepareSyntheticAlarmChannel(Context context) {
        if(!StayAlarmAndroid.usesSyntheticAlarmChannel(context))return;
        NotificationManager manager=(NotificationManager)context.getSystemService(Context.NOTIFICATION_SERVICE);
        if(manager==null)return;
        NotificationChannel channel=new NotificationChannel(StayAlarmAndroid.SYNTHETIC_ALARM_CHANNEL,
            "Despertador CrewCheck (teste)",NotificationManager.IMPORTANCE_HIGH);
        AudioAttributes audio=new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();
        channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),audio);
        channel.enableVibration(true);
        manager.createNotificationChannel(channel);
    }
}
