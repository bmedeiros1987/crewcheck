package com.crewcheck.app;

import android.content.Context;
import android.webkit.WebView;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import org.json.JSONObject;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Life reminder port. Unlike a JavascriptInterface, Android injects it only into the
 * official origin and reports the calling frame, so an embedded page never reaches it. */
final class LifeReminderHostAndroid {
    static final String PORT="CrewCheckLifeHost";
    // One ordered queue: a cancel always runs after the schedule sent before it.
    private static final ExecutorService WORKER=Executors.newSingleThreadExecutor();
    private LifeReminderHostAndroid(){}
    static void install(Context context,WebView view){
        if(!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))return;
        Context app=context.getApplicationContext();
        WebViewCompat.addWebMessageListener(view,PORT,Collections.singleton("https://crewcheck.online"),(web,message,source,main,reply)->{
            final String data;
            try{
                if(!StayAlarmHostAndroid.admitted(main,source.toString(),web.getUrl()))return;
                data=message.getData();
            }catch(Exception malformed){return;}
            WORKER.execute(()->{
                String answer=answer(new LifeReminderAndroid(app).ledger(),data);
                if(answer!=null)view.post(()->{
                    try{if(StayAlarmHostAndroid.allowed(view.getUrl()))reply.postMessage(answer);}catch(Exception gone){/* page left */}
                });
            });
        });
    }
    /** Null means a malformed packet: it gets no answer and touches nothing. */
    static String answer(LifeReminderLedger ledger,String data){
        try{
            if(data==null||data.length()>16384)return null;
            JSONObject request=new JSONObject(data);
            if(!(request.opt("id") instanceof String)||!(request.opt("action") instanceof String))return null;
            String id=request.getString("id"),action=request.getString("action"),payload;
            if(id.isEmpty()||id.length()>64)return null;
            if("state".equals(action))payload=ledger.state();
            else if("update".equals(action)&&request.opt("payload") instanceof String)payload=ledger.update(request.getString("payload"));
            else return null;
            return new JSONObject().put("id",id).put("payload",payload).toString();
        }catch(Exception malformed){return null;}
    }
}
