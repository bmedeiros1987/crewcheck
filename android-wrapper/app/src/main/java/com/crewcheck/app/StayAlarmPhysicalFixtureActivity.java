package com.crewcheck.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.ContentResolver;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import com.crewcheck.app.StayAlarmPhysicalFixture.Tone;
import java.io.InputStream;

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
        AudioAttributes audio=new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();
        for(Tone tone:Tone.values()){
            // Do not reset an existing Android preference, including mute or disabled vibration.
            if(manager.getNotificationChannel(tone.channelId)!=null)continue;
            NotificationChannel channel=new NotificationChannel(tone.channelId,
                "Teste local CrewCheck · "+tone.label,NotificationManager.IMPORTANCE_HIGH);
            Uri uri=acousticTone(context,tone);
            if(uri!=null&&isReadable(context,uri))channel.setSound(uri,audio);
            else channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),audio);
            channel.enableVibration(true);
            manager.createNotificationChannel(channel);
        }
    }
    // Use names, not numeric resource IDs that may change on updates.
    private static Uri acousticTone(Context context,Tone tone) {
        if(tone.resource==null)return null;
        return new Uri.Builder().scheme(ContentResolver.SCHEME_ANDROID_RESOURCE)
            .authority(context.getPackageName()).appendPath("raw").appendPath(tone.resource).build();
    }
    private static boolean isReadable(Context context,Uri uri) {
        try(InputStream input=context.getContentResolver().openInputStream(uri)){
            return input!=null && input.read()=='O' && input.read()=='g' && input.read()=='g' && input.read()=='S';
        }catch(Exception unavailable){return false;}
    }
    static String toneSummary(Context context) {
        if(!StayAlarmAndroid.usesSyntheticAlarmChannel(context))return "";
        Tone tone=Tone.selected(context);
        String label="Toque selecionado: "+tone.label+". ";
        try{
            NotificationManager manager=(NotificationManager)context.getSystemService(Context.NOTIFICATION_SERVICE);
            NotificationChannel channel=manager.getNotificationChannel(tone.channelId);
            if(channel==null)return label+"Canal do despertador ausente.";
            Uri sound=channel.getSound();
            if(channel.getImportance()<NotificationManager.IMPORTANCE_DEFAULT||sound==null)
                return label+"Canal sem som. Confira as notificações deste app de teste.";
            if(sound.equals(acousticTone(context,tone)))return label+"Incluído no app para uso offline.";
            if(sound.equals(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)))
                return tone==Tone.SYSTEM?label:label+"O canal usa o despertador padrão do Android.";
            return label+"O canal usa o som personalizado no Android.";
        }catch(Exception unavailable){return label+"Som do canal não verificado.";}
    }
}
