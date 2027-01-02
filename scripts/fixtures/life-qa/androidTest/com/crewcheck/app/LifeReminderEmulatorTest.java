package com.crewcheck.app;

import static org.junit.Assert.*;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.service.notification.StatusBarNotification;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.io.ByteArrayInputStream;
import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Real WebView, AlarmManager, receiver and notification tray on a throwaway emulator.
 * Every page is synthetic and served in process: nothing reaches the network. */
@RunWith(AndroidJUnit4.class)
public class LifeReminderEmulatorTest {
    private static final String OFFICIAL="https://crewcheck.online/", EMBED="https://www.google.com/maps/embed";
    // Each frame reports what it can see through document.title of the top page.
    private static final String PROBE="<script>function probe(tell){var p=window.CrewCheckLifeHost;"
        +"if(!p)[parent,top].forEach(function(w){try{p=p||w.CrewCheckLifeHost;}catch(e){}});if(!p){tell('absent');return;}"
        +"var done=false;p.addEventListener('message',function(e){if(!done){done=true;tell('answered');}});"
        +"p.postMessage(JSON.stringify({id:'probe',action:'state'}));setTimeout(function(){if(!done){done=true;tell('silent');}},3000);}</script>";
    private final Context app=InstrumentationRegistry.getInstrumentation().getTargetContext();
    private LifeReminderQaActivity activity; private WebView web;

    @Before public void setup() throws Exception {
        assertTrue("isolated package only",app.getPackageName().startsWith("com.crewcheck.app.lifeqa"));
        shell("pm grant "+app.getPackageName()+" android.permission.POST_NOTIFICATIONS");
        shell("appops set "+app.getPackageName()+" SCHEDULE_EXACT_ALARM allow");
        app.getSharedPreferences("crewcheck_local_reminder_fence_v1",0).edit().clear().commit();
        tray().cancelAll();
        activity=(LifeReminderQaActivity)InstrumentationRegistry.getInstrumentation().startActivitySync(
            new Intent(app,LifeReminderQaActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        assertTrue(new NotificationLedgerAndroid(app).ledger().scope("synthetic-A"));
    }
    @After public void close(){InstrumentationRegistry.getInstrumentation().runOnMainSync(()->{if(web!=null)web.destroy();activity.finish();});}

    @Test public void officialPageUsesThePortAndEmbeddedPagesNeverDo() throws Exception {
        open(OFFICIAL,PROBE+"<iframe src='"+EMBED+"'></iframe><iframe src='"+OFFICIAL+"inner'></iframe><script>"
            +"window.seen={};addEventListener('message',function(e){seen[e.origin]=e.data;});probe(function(r){seen.top=r;});</script>");
        JSONObject seen=waitForSeen(3);
        assertEquals("answered",seen.getString("top"));
        assertEquals("the map embed must not see the port, not even through parent or top","absent",seen.getString("https://www.google.com"));
        assertNotEquals("a nested frame must get no answer","answered",seen.getString("https://crewcheck.online"));
    }
    @Test public void anotherSiteInTheMainFrameHasNoPort() throws Exception {
        open("https://example.com/",PROBE+"<script>window.seen={};probe(function(r){seen.top=r;});</script>");
        assertEquals("absent",waitForSeen(1).getString("top"));
    }
    @Test public void scheduledThroughThePageIsDeliveredOnce() throws Exception {
        open(OFFICIAL,"ok");
        String id="hydration:"+LocalDate.now()+":daily";
        long replaced=SystemClock.elapsedRealtime()+20_000;
        assertEquals("accepted",update(id,"replace",1,20).getString("status"));
        assertEquals("a repeat replaces, never duplicates","accepted",update(id,"replace",2,8).getString("status"));
        assertTrue(waitForTitle("TESTE Life",45));
        assertEquals(1,count("TESTE Life"));
        // Clear the tray, then let the replaced time pass: a surviving old alarm would show up again.
        tray().cancelAll();
        control(20);assertTrue(waitForTitle("TESTE controle",60));
        SystemClock.sleep(Math.max(0,replaced-SystemClock.elapsedRealtime())+4000);
        assertEquals("the replaced time must not deliver again",0,count("TESTE Life"));
        // A notice already on screen leaves with the cancellation.
        assertEquals("accepted",update(id,"replace",3,5).getString("status"));assertTrue(waitForTitle("TESTE Life",45));
        assertEquals("cancelled",update(id,"cancel",4,0).getString("status"));
        SystemClock.sleep(1000);assertEquals(0,count("TESTE Life"));
    }
    @Test public void switchedOffNeverArrivesAndTheOtherModuleDoes() throws Exception {
        open(OFFICIAL,"ok");
        String id="movement:"+LocalDate.now()+":daily";
        assertEquals("accepted",update(id,"replace",1,10).getString("status"));
        control(16);
        assertEquals("cancelled",update(id,"cancel",2,0).getString("status"));
        assertTrue("the other module still arrives",waitForTitle("TESTE controle",60));
        SystemClock.sleep(4000);assertEquals(0,count("TESTE Life"));
    }
    @Test public void accountChangeDropsTheOldReminder() throws Exception {
        open(OFFICIAL,"ok");
        assertEquals("accepted",update("study:"+LocalDate.now()+":daily","replace",1,10).getString("status"));
        assertTrue(new NotificationLedgerAndroid(app).ledger().scope("synthetic-B"));
        control(16);assertTrue(waitForTitle("TESTE controle",60));
        SystemClock.sleep(4000);assertEquals(0,count("TESTE Life"));
    }

    private void open(String url,String body) throws Exception {
        CountDownLatch loaded=new CountDownLatch(1);
        InstrumentationRegistry.getInstrumentation().runOnMainSync(()->{
            web=new WebView(activity);web.getSettings().setJavaScriptEnabled(true);
            LifeReminderHostAndroid.install(activity,web);
            web.setWebViewClient(new WebViewClient(){
                @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                    String at=r.getUrl().toString();String page="";
                    if(r.isForMainFrame())page=body;
                    else if(at.startsWith(EMBED)||at.equals(OFFICIAL+"inner"))page=PROBE+"<script>probe(function(r){parent.postMessage(r,'*');});</script>";
                    return new WebResourceResponse("text/html","utf-8",new ByteArrayInputStream(("<!doctype html>"+page).getBytes(StandardCharsets.UTF_8)));
                }
                @Override public void onPageFinished(WebView v,String at){loaded.countDown();}
            });
            activity.setContentView(web);web.loadUrl(url);
        });
        assertTrue("page loaded",loaded.await(60,TimeUnit.SECONDS));
    }
    private String js(String code) throws Exception {
        CountDownLatch done=new CountDownLatch(1);AtomicReference<String> out=new AtomicReference<>();
        InstrumentationRegistry.getInstrumentation().runOnMainSync(()->web.evaluateJavascript(code,value->{out.set(value);done.countDown();}));
        assertTrue(done.await(20,TimeUnit.SECONDS));return out.get();
    }
    private JSONObject waitForSeen(int size) throws Exception {
        JSONObject seen=new JSONObject();
        for(int i=0;i<40&&seen.length()<size;i++){SystemClock.sleep(500);String raw=js("window.seen||{}");seen=new JSONObject(raw);}
        assertEquals(seen.toString(),size,seen.length());return seen;
    }
    /** Same packets as client/src/lib/lifeReminderHost.ts. */
    private JSONObject ask(String action,String payload) throws Exception {
        JSONObject packet=new JSONObject().put("id","t"+System.nanoTime()).put("action",action);if(payload!=null)packet.put("payload",payload);
        js("window.reply=null;if(!window.wired){window.wired=true;CrewCheckLifeHost.addEventListener('message',function(e){window.reply=JSON.parse(e.data);});}CrewCheckLifeHost.postMessage("+JSONObject.quote(packet.toString())+")");
        for(int i=0;i<40;i++){SystemClock.sleep(250);String raw=js("window.reply");if(raw!=null&&!raw.equals("null")){
            JSONObject reply=new JSONObject(raw);if(reply.getString("id").equals(packet.getString("id")))return new JSONObject(reply.getString("payload"));}}
        throw new AssertionError("no answer from the port");
    }
    private JSONObject update(String id,String op,long revision,int seconds) throws Exception {
        JSONObject request=new JSONObject().put("schemaVersion",1).put("op",op).put("context",ask("state",null).getString("context")).put("id",id).put("revision",revision);
        if(op.equals("replace"))request.put("at",System.currentTimeMillis()+seconds*1000L).put("title","TESTE Life").put("body","Aviso fictício.");
        return ask("update",request.toString());
    }
    private void control(int seconds){
        long at=System.currentTimeMillis()+seconds*1000L;String key=NotificationIdentity.key("TESTE controle","Aviso fictício.",at);
        assertTrue(new NotificationLedgerAndroid(app).ledger().schedule(key,at,epoch->{
            Intent intent=NotificationLedgerAndroid.envelope(app,key).putExtra("notificationKey",key).putExtra("notificationEpoch",epoch)
                .putExtra("scheduledAt",at).putExtra("title","TESTE controle").putExtra("body","Aviso fictício.");
            ((android.app.AlarmManager)app.getSystemService(Context.ALARM_SERVICE)).setExactAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP,at,
                android.app.PendingIntent.getBroadcast(app,0,intent,android.app.PendingIntent.FLAG_UPDATE_CURRENT|android.app.PendingIntent.FLAG_IMMUTABLE));
        }));
    }
    private NotificationManager tray(){return (NotificationManager)app.getSystemService(Context.NOTIFICATION_SERVICE);}
    private int count(String title){int n=0;for(StatusBarNotification s:tray().getActiveNotifications())
        if(String.valueOf(s.getNotification().extras.getCharSequence("android.title")).contains(title))n++;return n;}
    private boolean waitForTitle(String title,int seconds){for(int i=0;i<seconds*2;i++){if(count(title)>0)return true;SystemClock.sleep(500);}return false;}
    private static void shell(String command) throws Exception {
        ParcelFileDescriptor out=InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand(command);
        try(FileInputStream in=new ParcelFileDescriptor.AutoCloseInputStream(out)){while(in.read()!=-1){}}
    }
}
